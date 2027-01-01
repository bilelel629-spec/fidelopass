import { Hono } from 'hono';
import type { ApiEnv } from '../types';
import Stripe from 'stripe';
import { createServiceClient } from '../../src/lib/supabase';
import {
  buildOneTimeAnnualBillingUpdate,
  buildSubscriptionBillingUpdate,
  getStripe,
  loadPriceCatalog,
  normalizeBillingCountry,
  normalizeBillingCurrency,
  priceMatchesSlot,
  resolvePlanFromPriceId,
  resolvePriceSlot,
} from '../services/stripe-billing';
import { sendActivationEmail } from '../services/activation-email';
import { sendBillingLifecycleEmail } from '../services/billing-lifecycle-email';
import {
  commerceAccessFromReseller,
  findUserIdByEmail,
  resellerPlanToCommercePlan,
  resellerSubscriptionStatus,
  type ResellerPlan,
} from '../services/reseller';

export const stripeWebhookRoutes = new Hono<ApiEnv>();

type Db = ReturnType<typeof createServiceClient>;

/** Une erreur de la base interrompt le traitement : Stripe renverra l'événement au lieu de le croire enregistré. */
async function must<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(`base de données : ${error.message}`);
  return data;
}

/** Enregistre sur le commerce, et dit s'il existe encore. */
async function saveCommerce(db: Db, commerceId: string, updates: Record<string, unknown>): Promise<boolean> {
  const rows = await must(db.from('commerces').update(updates).eq('id', commerceId).select('id'));
  return (rows?.length ?? 0) > 0;
}

/** Un e-mail en panne ne doit pas faire échouer un paiement déjà enregistré. */
async function notify(email: Promise<unknown>) {
  await email.catch((error) => console.error('[stripe-webhook] e-mail non envoyé :', error instanceof Error ? error.message : error));
}

/** Retrouve commerce_id depuis une session ou subscription Stripe */
function getCommerceIdFromMetadata(metadata: Stripe.Metadata | null): string | null {
  return metadata?.commerce_id || null;
}

/** Retrouve commerce_id depuis le Stripe customer ID (prioritaire — évite un scan full auth.users) */
async function getCommerceIdFromStripeCustomer(db: Db, customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const rows = await must(db.from('commerces').select('id').eq('stripe_customer_id', customerId).limit(2));
  return rows?.length === 1 ? rows[0].id : null;
}

/** Retrouve commerce_id depuis l'email du customer (fallback uniquement) */
async function getCommerceIdFromEmail(db: Db, email: string | null): Promise<string | null> {
  if (!email) return null;
  const userId = await findUserIdByEmail(db, email);
  if (!userId) return null;
  const rows = await must(db.from('commerces').select('id').eq('user_id', userId).limit(2));
  return rows?.length === 1 ? rows[0].id : null;
}

/** Vrai si le client suit un autre abonnement que celui-ci. */
async function isReplaced(db: Db, table: 'commerces' | 'reseller_merchants', id: string, subscriptionId: string) {
  const row = await must(db.from(table).select('stripe_subscription_id').eq('id', id).maybeSingle());
  return Boolean(row?.stripe_subscription_id) && row!.stripe_subscription_id !== subscriptionId;
}

/** Un ancien abonnement impayé ou terminé ne doit jamais écraser celui qui l'a remplacé. */
async function isSuperseded(db: Db, table: 'commerces' | 'reseller_merchants', id: string, sub: Stripe.Subscription) {
  return !['active', 'trialing'].includes(sub.status) && await isReplaced(db, table, id, sub.id);
}

/** L'abonnement d'une facture, selon l'ancien et le nouveau format de Stripe. */
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const sub = (invoice as Stripe.Invoice & { subscription?: string | Stripe.Subscription | null }).subscription
    ?? invoice.parent?.subscription_details?.subscription;
  return (typeof sub === 'string' ? sub : sub?.id) ?? null;
}

/** Ajoute les crédits d'un achat une seule fois, même si Stripe envoie plusieurs messages pour lui. */
async function creditSms(db: Db, sessionId: string, commerceId: string, credits: number) {
  if (!Number.isInteger(credits) || credits <= 0) return;
  const event_id = `sms:${sessionId}`;
  const { error } = await db.from('stripe_events_processed').insert({ event_id });
  if (error?.code === '23505') {
    console.warn('[stripe-webhook] crédits SMS déjà traités pour cet achat :', { sessionId, commerceId, credits });
    return;
  }
  if (error) throw new Error(`base de données : ${error.message}`);
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const row = await must(db.from('commerces').select('sms_credits').eq('id', commerceId).maybeSingle());
      if (!row) throw new Error(`commerce ${commerceId} introuvable pour ses crédits SMS`);
      // N'écrit que si le solde n'a pas bougé entre-temps (un SMS envoyé au même moment, par exemple).
      const update = db.from('commerces').update({ sms_credits: (row.sms_credits ?? 0) + credits }).eq('id', commerceId);
      const saved = await must((row.sms_credits === null ? update.is('sms_credits', null) : update.eq('sms_credits', row.sms_credits)).select('id'));
      if (saved?.length) {
        console.log('[stripe-webhook] → sms_credits +', credits);
        return;
      }
    }
    throw new Error('solde SMS modifié en continu');
  } catch (reason) {
    const { error: undoError } = await db.from('stripe_events_processed').delete().eq('event_id', event_id);
    if (undoError) console.error('[stripe-webhook] CRÉDITS SMS À AJOUTER À LA MAIN :', { sessionId, commerceId, credits });
    throw reason;
  }
}

async function getCommerceBillingContact(
  db: Db,
  commerceId: string,
  fallbackEmail?: string | null,
) {
  const data = await must(db
    .from('commerces')
    .select('nom, email, plan, plan_override')
    .eq('id', commerceId)
    .maybeSingle());

  return {
    commerceName: data?.nom ?? 'votre commerce',
    toEmail: data?.email ?? fallbackEmail ?? null,
    plan: data?.plan_override ?? data?.plan ?? null,
  };
}

function formatStripeAmount(amount: number | null | undefined, currency: string | null | undefined): string | null {
  if (typeof amount !== 'number') return null;
  const currencyCode = String(currency ?? 'eur').toUpperCase();
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: currencyCode,
  }).format(amount / 100);
}

function formatStripeDate(timestamp: number | null | undefined): string | null {
  if (!timestamp) return null;
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date(timestamp * 1000));
}

function isResellerSubscriptionMetadata(metadata: Stripe.Metadata | null | undefined) {
  return metadata?.kind === 'reseller_merchant_subscription'
    && Boolean(metadata.reseller_id)
    && Boolean(metadata.reseller_merchant_id);
}

function centsFromMetadata(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : 0;
}

/** Dit si le dossier et le commerce concernés existent encore. */
async function updateResellerSubscriptionFromMetadata(
  db: Db,
  metadata: Stripe.Metadata,
  updates: Record<string, unknown>,
) {
  const resellerMerchantId = metadata.reseller_merchant_id;
  const merchantId = metadata.merchant_id;
  const plan = metadata.plan as ResellerPlan;
  const status = String(updates.subscription_status ?? 'active');
  const now = new Date().toISOString();

  const saved = await must(db.from('reseller_merchants').update({
    ...updates,
    updated_at: now,
  }).eq('id', resellerMerchantId).select('id'));
  if (!saved?.length) return false;

  const access = commerceAccessFromReseller(status);
  if (!merchantId || !access || !['starter', 'pro', 'premium'].includes(plan)) return true;
  // Le commerce a pu passer à un autre abonnement : la fin de l'ancien ne concerne que le dossier.
  if (!access.actif && typeof updates.stripe_subscription_id === 'string'
    && await isReplaced(db, 'commerces', merchantId, updates.stripe_subscription_id)) return true;
  const commerceUpdates: Record<string, unknown> = {
    ...access,
    plan: resellerPlanToCommercePlan(plan),
    reseller_id: metadata.reseller_id,
    reseller_merchant_id: resellerMerchantId,
    reseller_payment_mode: String(metadata.payment_mode ?? 'stripe_direct'),
    reseller_price_cents: centsFromMetadata(metadata.reseller_price_cents),
    reseller_platform_fee_cents: centsFromMetadata(metadata.platform_fee_cents),
    updated_at: now,
  };
  if (typeof updates.stripe_customer_id === 'string') commerceUpdates.stripe_customer_id = updates.stripe_customer_id;
  if (typeof updates.stripe_subscription_id === 'string') commerceUpdates.stripe_subscription_id = updates.stripe_subscription_id;
  return saveCommerce(db, merchantId, commerceUpdates);
}

async function handleResellerCheckoutCompleted(
  db: Db,
  session: Stripe.Checkout.Session,
  sub: Stripe.Subscription | null,
) {
  const metadata = session.metadata;
  if (!metadata || !isResellerSubscriptionMetadata(metadata)) return false;
  if (sub && await isSuperseded(db, 'reseller_merchants', metadata.reseller_merchant_id, sub)) return true;
  const saved = await updateResellerSubscriptionFromMetadata(db, metadata, {
    stripe_customer_id: typeof session.customer === 'string' ? session.customer : null,
    stripe_subscription_id: typeof session.subscription === 'string' ? session.subscription : null,
    stripe_checkout_session_id: session.id,
    subscription_status: sub ? resellerSubscriptionStatus(sub) : 'incomplete',
    started_at: new Date(session.created * 1000).toISOString(),
    ...(sub?.status === 'canceled' ? {} : { cancelled_at: null }),
  });
  if (!saved) throw new Error(`commerçant revendeur introuvable pour la session ${session.id}`);
  if (metadata.referral_id) {
    await must(db.from('reseller_referrals').update({
      reseller_merchant_id: metadata.reseller_merchant_id,
      merchant_id: metadata.merchant_id || null,
      checkout_session_id: session.id,
      status: session.subscription ? 'active' : 'paid',
      updated_at: new Date().toISOString(),
    }).eq('id', metadata.referral_id).eq('reseller_id', metadata.reseller_id));
    const { error } = await db.from('reseller_link_events').insert({
      reseller_id: metadata.reseller_id,
      event_type: 'checkout_completed',
      plan: metadata.plan ?? null,
      metadata: {
        referral_id: metadata.referral_id,
        reseller_merchant_id: metadata.reseller_merchant_id,
        merchant_id: metadata.merchant_id ?? null,
        checkout_session_id: session.id,
      },
    });
    if (error) console.warn('[stripe-webhook] reseller link event failed:', error.message);
  }
  return true;
}

async function handleResellerSubscriptionEvent(
  db: Db,
  sub: Stripe.Subscription,
) {
  if (!isResellerSubscriptionMetadata(sub.metadata)) return false;
  const status = resellerSubscriptionStatus(sub);
  if (await isSuperseded(db, 'reseller_merchants', sub.metadata.reseller_merchant_id, sub)) return true;
  await updateResellerSubscriptionFromMetadata(db, sub.metadata, {
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null,
    stripe_subscription_id: sub.id,
    subscription_status: status,
    cancelled_at: status === 'cancelled' ? new Date().toISOString() : null,
  });
  if (sub.metadata.referral_id && status === 'active') {
    await must(db.from('reseller_referrals').update({
      status: 'active',
      updated_at: new Date().toISOString(),
    }).eq('id', sub.metadata.referral_id).eq('reseller_id', sub.metadata.reseller_id));
  }
  return true;
}

async function handleResellerInvoiceSucceeded(
  db: Db,
  subscription: Stripe.Subscription | null,
  event: Stripe.Event,
  invoice: Stripe.Invoice,
) {
  if (!subscription || !isResellerSubscriptionMetadata(subscription.metadata)) return false;
  const metadata = subscription.metadata;
  await handleResellerSubscriptionEvent(db, subscription);
  const amountPaid = centsFromMetadata(invoice.amount_paid);
  const platformFee = centsFromMetadata(metadata.platform_fee_cents);
  const resellerCommission = Math.max(0, amountPaid - platformFee);
  const invoiceAny = invoice as Stripe.Invoice & {
    charge?: string | Stripe.Charge | null;
    payment_intent?: string | Stripe.PaymentIntent | null;
  };
  const paymentIntentId = typeof invoiceAny.payment_intent === 'string'
    ? invoiceAny.payment_intent
    : invoiceAny.payment_intent?.id ?? null;
  const chargeId = typeof invoiceAny.charge === 'string'
    ? invoiceAny.charge
    : invoiceAny.charge?.id ?? null;
  const { error: transactionError } = await db.from('reseller_transactions').upsert({
    reseller_id: metadata.reseller_id,
    merchant_id: metadata.merchant_id || null,
    reseller_merchant_id: metadata.reseller_merchant_id,
    type: 'subscription_paid',
    amount_cents: amountPaid,
    platform_fee_cents: platformFee,
    reseller_amount_cents: resellerCommission,
    currency: String(invoice.currency ?? metadata.currency ?? 'eur').toLowerCase(),
    stripe_event_id: event.id,
    stripe_payment_intent_id: paymentIntentId,
    stripe_charge_id: chargeId,
    stripe_invoice_id: invoice.id,
    metadata: {
      subscription_id: subscription.id,
      billing_reason: invoice.billing_reason,
      payment_mode: metadata.payment_mode ?? 'stripe_direct',
    },
  }, { onConflict: 'stripe_event_id', ignoreDuplicates: true });
  if (transactionError) console.error('[stripe-webhook] historique revendeur non enregistré :', transactionError.message);
  try {
    const linePeriod = invoice.lines?.data?.[0]?.period;
    const customerId = typeof invoice.customer === 'string'
      ? invoice.customer
      : (invoice.customer as Stripe.Customer | null)?.id ?? null;
    const { error: commissionError } = await db.from('reseller_commissions').upsert({
      reseller_id: metadata.reseller_id,
      reseller_merchant_id: metadata.reseller_merchant_id,
      merchant_id: metadata.merchant_id || null,
      stripe_customer_id: customerId,
      stripe_subscription_id: subscription.id,
      stripe_invoice_id: invoice.id,
      stripe_charge_id: chargeId,
      stripe_payment_intent_id: paymentIntentId,
      stripe_event_id: event.id,
      period_start: linePeriod?.start ? new Date(linePeriod.start * 1000).toISOString() : null,
      period_end: linePeriod?.end ? new Date(linePeriod.end * 1000).toISOString() : null,
      plan: metadata.plan ?? null,
      amount_paid_cents: amountPaid,
      platform_fee_cents: platformFee,
      reseller_commission_cents: resellerCommission,
      currency: String(invoice.currency ?? metadata.currency ?? 'eur').toLowerCase(),
      status: 'pending',
      metadata: {
        subscription_id: subscription.id,
        billing_reason: invoice.billing_reason ?? null,
        payment_mode: metadata.payment_mode ?? 'stripe_direct',
      },
    }, { onConflict: 'stripe_invoice_id' });
    if (commissionError) {
      console.warn('[stripe-webhook] reseller commission upsert failed:', commissionError.message);
    }
  } catch (error) {
    console.warn('[stripe-webhook] reseller commission upsert failed:', error instanceof Error ? error.message : error);
  }
  return true;
}

async function handleResellerInvoiceFailed(
  db: Db,
  subscription: Stripe.Subscription | null,
  event: Stripe.Event,
  invoice: Stripe.Invoice,
) {
  if (!subscription || !isResellerSubscriptionMetadata(subscription.metadata)) return false;
  const metadata = subscription.metadata;
  await handleResellerSubscriptionEvent(db, subscription);
  const { error: transactionError } = await db.from('reseller_transactions').upsert({
    reseller_id: metadata.reseller_id,
    merchant_id: metadata.merchant_id || null,
    reseller_merchant_id: metadata.reseller_merchant_id,
    type: 'failed_payment',
    amount_cents: centsFromMetadata(invoice.amount_due),
    platform_fee_cents: centsFromMetadata(metadata.platform_fee_cents),
    reseller_amount_cents: 0,
    currency: String(invoice.currency ?? metadata.currency ?? 'eur').toLowerCase(),
    stripe_event_id: event.id,
    stripe_invoice_id: invoice.id,
    metadata: {
      subscription_id: subscription.id,
      attempt_count: invoice.attempt_count,
    },
  }, { onConflict: 'stripe_event_id', ignoreDuplicates: true });
  if (transactionError) console.error('[stripe-webhook] historique revendeur non enregistré :', transactionError.message);
  return true;
}

/** POST /api/stripe-webhook */
stripeWebhookRoutes.post('/', async (c) => {
  const stripe = getStripe();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.error('[stripe-webhook] STRIPE_WEBHOOK_SECRET manquant');
    return c.json({ error: 'Configuration webhook manquante' }, 500);
  }
  if (!webhookSecret.startsWith('whsec_')) {
    console.warn('[stripe-webhook] STRIPE_WEBHOOK_SECRET ne commence pas par whsec_. Vérifiez le secret du endpoint Stripe exact.');
  }

  const sig = c.req.header('stripe-signature');
  if (!sig) return c.json({ error: 'Signature manquante' }, 400);

  const rawBody = await c.req.text();
  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    console.error('[stripe-webhook] Signature invalide :', (err as Error).message);
    return c.json({ error: 'Signature invalide' }, 400);
  }

  const db = createServiceClient();
  const priceIds = loadPriceCatalog();
  console.log('[stripe-webhook] event received', {
    id: event.id,
    type: event.type,
    livemode: event.livemode,
    created: event.created,
  });

  const requestOptions = event.account ? { stripeAccount: event.account } : undefined;
  // Un événement renvoyé peut dater : on relit toujours l'état actuel de l'abonnement chez Stripe.
  const loadSubscription = (id: string) => stripe.subscriptions.retrieve(id, {}, requestOptions);

  try {
    // Idempotency : ignore les événements déjà traités (retry Stripe)
    const alreadyProcessed = await must(db
      .from('stripe_events_processed')
      .select('event_id')
      .eq('event_id', event.id)
      .maybeSingle());

    if (alreadyProcessed) {
      console.log('[stripe-webhook] Event déjà traité, ignoré :', event.id);
      return c.json({ received: true });
    }

    switch (event.type) {

      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const subscription = typeof session.subscription === 'string' ? await loadSubscription(session.subscription) : null;
        if (await handleResellerCheckoutCompleted(db, session, subscription)) {
          console.log('[stripe-webhook] reseller checkout completed | session:', session.id);
          break;
        }

        const lineItems = await stripe.checkout.sessions.listLineItems(session.id, { limit: 20 }, requestOptions);
        const purchasedPriceIds = lineItems.data
          .map((item) => item.price?.id)
          .filter((id): id is string => Boolean(id));
        const firstPriceId = purchasedPriceIds[0] ?? null;
        const selectedPlanFromMetadata = (() => {
          const plan = String(session.metadata?.selected_plan ?? '').toLowerCase();
          return (plan === 'starter' || plan === 'pro' || plan === 'business') ? plan : null;
        })();
        const matchedPlanFromLineItems = purchasedPriceIds
          .map((id) => resolvePlanFromPriceId(id, priceIds))
          .find((plan): plan is 'starter' | 'pro' | 'business' => Boolean(plan)) ?? null;
        const matchedPlan = selectedPlanFromMetadata ?? matchedPlanFromLineItems;
        const planPriceId = purchasedPriceIds.find((id) => resolvePlanFromPriceId(id, priceIds)) ?? firstPriceId;
        const hasAccompagnementLineItem = purchasedPriceIds.some((id) => priceMatchesSlot(id, 'accompagnement', priceIds));

        const commerceId = getCommerceIdFromMetadata(session.metadata)
          ?? await getCommerceIdFromEmail(db, session.customer_details?.email ?? null);

        if (!commerceId) {
          if (matchedPlan || purchasedPriceIds.some((id) => resolvePriceSlot(id, priceIds))) {
            throw new Error(`paiement reçu sans commerce retrouvé, session ${session.id}`);
          }
          console.warn('[stripe-webhook] Paiement étranger à Fidelopass, ignoré :', session.id);
          break;
        }

        const save = async (updates: Record<string, unknown>) => {
          if (!await saveCommerce(db, commerceId, updates)) {
            throw new Error(`paiement reçu pour un commerce introuvable (${commerceId}), session ${session.id}`);
          }
        };

        if (subscription && await isSuperseded(db, 'commerces', commerceId, subscription)) break;

        // Sauvegarde du customer Stripe
        if (session.customer && typeof session.customer === 'string') {
          await save({ stripe_customer_id: session.customer });
        }

        if (session.metadata?.onboarding_addon === 'true') {
          await save({
            onboarding_purchased: true,
            billing_currency: normalizeBillingCurrency(session.currency ?? session.metadata?.billing_currency),
            billing_country: normalizeBillingCountry(session.metadata?.billing_country),
            billing_currency_locked_at: new Date().toISOString(),
          });
          console.log('[stripe-webhook] → onboarding_purchased = true (addon inclus au checkout abonnement)');
        }

        console.log('[stripe-webhook] checkout.session.completed | commerce:', commerceId, '| prices:', purchasedPriceIds);

        if (matchedPlan) {
          const planSlot = planPriceId ? resolvePriceSlot(planPriceId, priceIds) : null;
          const planUpdate: Record<string, unknown> = {
            plan: matchedPlan,
            billing_status: session.mode === 'subscription' ? 'trialing' : 'active',
            stripe_price_id: planPriceId,
            billing_currency: normalizeBillingCurrency(session.currency ?? session.metadata?.billing_currency),
            billing_country: normalizeBillingCountry(session.metadata?.billing_country),
            billing_currency_locked_at: new Date().toISOString(),
          };
          if (matchedPlan === 'business') {
            planUpdate.onboarding_purchased = true;
          }

          if (session.mode === 'payment' && planSlot) {
            Object.assign(planUpdate, buildOneTimeAnnualBillingUpdate(
              planSlot,
              planPriceId,
              session.created,
              normalizeBillingCurrency(session.currency ?? session.metadata?.billing_currency),
              normalizeBillingCountry(session.metadata?.billing_country),
            ));
          }

          if (subscription) {
            Object.assign(planUpdate, buildSubscriptionBillingUpdate(subscription, priceIds).updates);
          }

          await save(planUpdate);
          console.log('[stripe-webhook] → plan =', matchedPlan);

          const contact = await getCommerceBillingContact(db, commerceId, session.customer_details?.email ?? null);
          if (contact.toEmail) {
            await notify(sendActivationEmail({
              toEmail: contact.toEmail,
              commerceName: contact.commerceName,
              plan: matchedPlan,
              billingStatus: String(planUpdate.billing_status) === 'trialing' ? 'trialing' : 'active',
            }));
          }
        } else if (priceMatchesSlot(firstPriceId, 'scanner', priceIds)) {
          console.log('[stripe-webhook] → scanner add-on ignored: scanners are unlimited');
        } else if (priceMatchesSlot(firstPriceId, 'sms_100', priceIds)) {
          await creditSms(db, session.id, commerceId, 100);
        } else if (priceMatchesSlot(firstPriceId, 'sms_500', priceIds)) {
          await creditSms(db, session.id, commerceId, 500);
        } else if (priceMatchesSlot(firstPriceId, 'sms_2000', priceIds)) {
          await creditSms(db, session.id, commerceId, 2000);
        } else if (firstPriceId && !hasAccompagnementLineItem) {
          // Fallback : utilise les metadata du price
          const price = await stripe.prices.retrieve(firstPriceId, {}, requestOptions);
          const action = price.metadata?.action;
          const plan = price.metadata?.plan;
          if (plan === 'starter' || plan === 'pro' || plan === 'business') {
            await save({
              plan,
              billing_status: session.mode === 'subscription' ? 'trialing' : 'active',
              ...(plan === 'business' ? { onboarding_purchased: true } : {}),
            });
          } else if (action === 'onboarding_purchased') {
            await save({ onboarding_purchased: true });
          } else if (action === 'sms_credits') {
            await creditSms(db, session.id, commerceId, parseInt(price.metadata?.credits ?? '0', 10));
          } else {
            console.error('[stripe-webhook] Achat non reconnu, rien n’a été activé | session:', session.id, '| prix:', firstPriceId);
          }
        }

        if (hasAccompagnementLineItem) {
          await save({ onboarding_purchased: true });
          console.log('[stripe-webhook] → onboarding_purchased = true (line item)');
        }

        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const sub = await loadSubscription((event.data.object as Stripe.Subscription).id);
        if (await handleResellerSubscriptionEvent(db, sub)) {
          console.log('[stripe-webhook] reseller subscription sync | subscription:', sub.id);
          break;
        }

        const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null;
        const commerceId = getCommerceIdFromMetadata(sub.metadata)
          ?? await getCommerceIdFromStripeCustomer(db, customerId);
        // Jamais payé : rien à ouvrir. Terminé : « customer.subscription.deleted » s'en charge.
        if (!commerceId || sub.status === 'canceled' || sub.status.startsWith('incomplete')) break;
        if (await isSuperseded(db, 'commerces', commerceId, sub)) break;

        const { updates, plan, priceId } = buildSubscriptionBillingUpdate(sub, priceIds);
        if (!await saveCommerce(db, commerceId, updates)) {
          console.warn('[stripe-webhook] subscription updated, commerce supprimé :', commerceId);
          break;
        }
        console.log('[stripe-webhook] subscription updated | commerce:', commerceId, '| plan:', plan ?? '(inchangé)', '| priceId:', priceId);
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        if (await handleResellerSubscriptionEvent(db, sub)) {
          console.log('[stripe-webhook] reseller subscription deleted | subscription:', sub.id);
          break;
        }

        const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null;
        const commerceId = getCommerceIdFromMetadata(sub.metadata)
          ?? await getCommerceIdFromStripeCustomer(db, customerId);
        if (!commerceId || await isReplaced(db, 'commerces', commerceId, sub.id)) break;
        const { updates } = buildSubscriptionBillingUpdate(sub, priceIds);
        const saved = await saveCommerce(db, commerceId, {
          ...updates,
          stripe_subscription_id: null,
          billing_status: 'canceled',
          billing_cancel_at_period_end: false,
          billing_access_ends_at: null,
        });
        if (!saved) break;
        const contact = await getCommerceBillingContact(db, commerceId);
        if (contact.toEmail) {
          await notify(sendBillingLifecycleEmail({
            toEmail: contact.toEmail,
            commerceName: contact.commerceName,
            kind: 'subscription_canceled',
            plan: contact.plan,
          }));
        }
        console.log('[stripe-webhook] subscription deleted → billing_status = canceled | commerce:', commerceId);
        break;
      }

      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as Stripe.Invoice;
        const subscriptionId = invoiceSubscriptionId(invoice);
        const subscription = subscriptionId ? await loadSubscription(subscriptionId) : null;
        if (await handleResellerInvoiceSucceeded(db, subscription, event, invoice)) {
          console.log('[stripe-webhook] reseller invoice paid | invoice:', invoice.id);
          break;
        }

        const customerId = typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer as Stripe.Customer | null)?.id ?? null;
        let commerceId: string | null = await getCommerceIdFromStripeCustomer(db, customerId);

        if (!commerceId && subscription) {
          commerceId = getCommerceIdFromMetadata(subscription.metadata);
          if (commerceId && subscription.status !== 'canceled' && !await isSuperseded(db, 'commerces', commerceId, subscription)) {
            await saveCommerce(db, commerceId, buildSubscriptionBillingUpdate(subscription, priceIds).updates);
          }
        }

        if (commerceId) {
          const comm = await must(db.from('commerces').select('billing_status').eq('id', commerceId).maybeSingle());
          const settled = !subscription
            || (['active', 'trialing'].includes(subscription.status) && !await isReplaced(db, 'commerces', commerceId, subscription.id));
          if (comm?.billing_status === 'past_due' && settled) {
            await saveCommerce(db, commerceId, {
              billing_status: 'active',
              billing_currency: normalizeBillingCurrency(invoice.currency),
              billing_currency_locked_at: new Date().toISOString(),
            });
            console.log('[stripe-webhook] invoice.payment_succeeded → billing_status = active (était past_due) | commerce:', commerceId);
          } else {
            console.log('[stripe-webhook] invoice.payment_succeeded | commerce:', commerceId, '| statut:', comm?.billing_status);
          }
          let invoiceDocument: { number: string; pdfUrl: string } | undefined;
          if (customerId && invoice.amount_paid > 0 && invoice.number && invoice.invoice_pdf && invoice.customer_email) {
            const customer = await stripe.customers.retrieve(customerId, {}, requestOptions);
            if (!customer.deleted && customer.metadata.fidelopass_email_invoices === 'true'
              && customer.email?.toLowerCase() === invoice.customer_email.toLowerCase()
              && new URL(invoice.invoice_pdf).origin === 'https://pay.stripe.com') {
              invoiceDocument = { number: invoice.number, pdfUrl: invoice.invoice_pdf };
            }
          }
          if (invoiceDocument || invoice.billing_reason !== 'subscription_create') {
            const contact = await getCommerceBillingContact(db, commerceId, invoice.customer_email ?? null);
            const recipient = invoiceDocument ? invoice.customer_email : contact.toEmail;
            if (recipient) {
              const invoiceAny = invoice as Stripe.Invoice & { next_payment_attempt?: number | null };
              await notify(sendBillingLifecycleEmail({
                toEmail: recipient,
                invoice: invoiceDocument,
                commerceName: contact.commerceName,
                kind: 'payment_succeeded',
                plan: contact.plan,
                amountLabel: formatStripeAmount(invoice.amount_paid, invoice.currency),
                nextBillingDate: formatStripeDate(invoiceAny.next_payment_attempt),
              }));
            }
          }
        }
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        // Un échec signalé en retard ne doit pas couper l'accès d'un client qui a payé depuis.
        const current = await stripe.invoices.retrieve(invoice.id!, {}, requestOptions);
        if (current.status === 'paid' || current.status === 'void') break;
        const subscriptionId = invoiceSubscriptionId(invoice);
        const subscription = subscriptionId ? await loadSubscription(subscriptionId) : null;
        if (await handleResellerInvoiceFailed(db, subscription, event, invoice)) {
          console.log('[stripe-webhook] reseller invoice failed | invoice:', invoice.id);
          break;
        }

        const customerId = typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer as Stripe.Customer | null)?.id ?? null;
        let commerceId: string | null = await getCommerceIdFromStripeCustomer(db, customerId);

        if (!commerceId && subscription) {
          commerceId = getCommerceIdFromMetadata(subscription.metadata);
          if (commerceId && subscription.status !== 'canceled' && !await isSuperseded(db, 'commerces', commerceId, subscription)) {
            await saveCommerce(db, commerceId, buildSubscriptionBillingUpdate(subscription, priceIds).updates);
          }
        }
        if (!commerceId && invoice.customer_email) {
          commerceId = await getCommerceIdFromEmail(db, invoice.customer_email);
        }
        if (!commerceId || (subscription && await isReplaced(db, 'commerces', commerceId, subscription.id))) break;

        // Abonnement toujours en règle, comme après un changement de forfait refusé par la banque : l'accès reste ouvert.
        const stillValid = subscription && ['active', 'trialing'].includes(subscription.status);
        // Le commerçant a déjà vu ce refus à l'écran.
        if (stillValid && invoice.billing_reason === 'subscription_update') break;
        if (!stillValid) {
          await saveCommerce(db, commerceId, {
            billing_status: 'past_due',
            billing_currency: normalizeBillingCurrency(invoice.currency),
            billing_currency_locked_at: new Date().toISOString(),
          });
        }
        const contact = await getCommerceBillingContact(db, commerceId, invoice.customer_email ?? null);
        if (contact.toEmail) {
          await notify(sendBillingLifecycleEmail({
            toEmail: contact.toEmail,
            commerceName: contact.commerceName,
            kind: 'payment_failed',
            plan: contact.plan,
            amountLabel: formatStripeAmount(invoice.amount_due, invoice.currency),
          }));
        }
        console.log('[stripe-webhook] invoice.payment_failed | accès conservé:', Boolean(stillValid), '| commerce:', commerceId);
        break;
      }

      case 'account.updated': {
        const account = event.data.object as Stripe.Account;
        const resellerId = account.metadata?.reseller_id ?? null;
        const query = db.from('resellers').update({
          stripe_onboarding_completed: Boolean(account.details_submitted) && (account.requirements?.currently_due ?? []).length === 0,
          stripe_charges_enabled: Boolean(account.charges_enabled),
          stripe_payouts_enabled: Boolean(account.payouts_enabled),
          updated_at: new Date().toISOString(),
        });
        const { error } = resellerId
          ? await query.eq('id', resellerId)
          : await query.eq('stripe_connect_account_id', account.id);
        if (error) console.warn('[stripe-webhook] reseller account sync failed:', error.message);
        break;
      }

      case 'charge.refunded': {
        const charge = event.data.object as Stripe.Charge;
        const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id ?? null;
        const { data: tx } = await db
          .from('reseller_transactions')
          .select('*')
          .or(`stripe_charge_id.eq.${charge.id}${paymentIntentId ? `,stripe_payment_intent_id.eq.${paymentIntentId}` : ''}`)
          .eq('type', 'subscription_paid')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (tx) {
          const refundedAmount = centsFromMetadata(charge.amount_refunded || charge.amount);
          const ratio = tx.amount_cents > 0 ? Math.min(1, refundedAmount / tx.amount_cents) : 1;
          await db.from('reseller_transactions').upsert({
            reseller_id: tx.reseller_id,
            merchant_id: tx.merchant_id,
            reseller_merchant_id: tx.reseller_merchant_id,
            type: 'refund',
            amount_cents: -refundedAmount,
            platform_fee_cents: -Math.round(centsFromMetadata(tx.platform_fee_cents) * ratio),
            reseller_amount_cents: -Math.round(centsFromMetadata(tx.reseller_amount_cents) * ratio),
            currency: tx.currency,
            stripe_event_id: event.id,
            stripe_payment_intent_id: paymentIntentId,
            stripe_charge_id: charge.id,
            metadata: { original_transaction_id: tx.id, refund_count: charge.refunds?.data?.length ?? null },
          }, { onConflict: 'stripe_event_id', ignoreDuplicates: true });
          try {
            const filters = [`stripe_charge_id.eq.${charge.id}`];
            if (paymentIntentId) filters.push(`stripe_payment_intent_id.eq.${paymentIntentId}`);
            const { error: commissionRefundError } = await db
              .from('reseller_commissions')
              .update({ status: 'refunded', updated_at: new Date().toISOString() })
              .or(filters.join(','));
            if (commissionRefundError) {
              console.warn('[stripe-webhook] reseller commission refund sync failed:', commissionRefundError.message);
            }
          } catch (error) {
            console.warn('[stripe-webhook] reseller commission refund sync failed:', error instanceof Error ? error.message : error);
          }
        }
        break;
      }

      default:
        console.log('[stripe-webhook] Event ignoré :', event.type);
    }

    // Marquer l'événement comme traité pour l'idempotence
    await must(db.from('stripe_events_processed')
      .upsert({ event_id: event.id }, { onConflict: 'event_id', ignoreDuplicates: true }));
  } catch (err) {
    // Réponse en échec : Stripe affiche l'erreur et renvoie l'événement pendant trois jours.
    console.error('[stripe-webhook] Erreur traitement :', event.type, event.id, (err as Error).message);
    return c.json({ error: 'Erreur interne' }, 500);
  }

  return c.json({ received: true });
});
