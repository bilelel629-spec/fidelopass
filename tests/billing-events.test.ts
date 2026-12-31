import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import Stripe from 'stripe';
import { fakeSupabase, json, type Row, type Write } from './fake-supabase';

const SECRET = 'whsec_fixture';
const tables: Record<string, Row[]> = {};
const subscriptions: Record<string, any> = {};
const invoices: Record<string, any> = {};
const lineItems: Record<string, any[]> = {};
const sessions: Record<string, any> = {};
let stripeCalls: { method: string; path: string; params: any }[] = [];
let stripeDown = false;
let failTable: ((write: Write) => boolean) | null = null;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let app: Hono;
let sequence = 0;

const metadata = {
  kind: 'reseller_merchant_subscription', reseller_id: 'reseller', reseller_merchant_id: 'rm', merchant_id: 'shop-rm',
  plan: 'starter', payment_mode: 'stripe_direct', reseller_price_cents: '9900', platform_fee_cents: '5900',
};
const shop = (id = 'shop') => tables.commerces.find((row) => row.id === id)!;
const merchant = (id = 'rm') => tables.reseller_merchants.find((row) => row.id === id)!;
const subscription = (id: string, extra: Row = {}) => (subscriptions[id] = {
  id, object: 'subscription', status: 'active', customer: 'cus_shop', metadata: { commerce_id: 'shop', selected_plan: 'pro' },
  items: { data: [{ id: 'si', price: { id: 'price_x', currency: 'eur' } }] }, pause_collection: null, ...extra,
});

/** Les mêmes refus que la vraie base : états autorisés, doublons, index partiels. */
function refuse(write: Write) {
  if (failTable?.(write)) return { code: '57014', message: 'panne de la base' };
  const row = [write.body].flat()[0] ?? {};
  if (write.path === 'commerces' && row.billing_status && !['unpaid', 'trialing', 'active', 'past_due', 'canceled'].includes(row.billing_status)) {
    return { code: '23514', message: 'commerces_billing_status_check' };
  }
  if (write.path === 'commerces' && row.billing_commitment && !['monthly-flex', 'annual-12m-monthly', 'annual-12m-once', 'unknown'].includes(row.billing_commitment)) {
    return { code: '23514', message: 'commerces_billing_commitment_check' };
  }
  if (write.path === 'stripe_events_processed' && write.method === 'POST' && tables.stripe_events_processed.some((item) => item.event_id === row.event_id)) {
    return { code: '23505', message: 'duplicate key' };
  }
  if (['reseller_transactions', 'reseller_commissions'].includes(write.path) && write.method === 'POST') {
    return { code: '42P10', message: 'no unique or exclusion constraint matching the ON CONFLICT specification' };
  }
  return null;
}

async function send(type: string, object: any, id = `evt_${++sequence}`) {
  const payload = JSON.stringify({ id, object: 'event', type, created: 1, livemode: false, data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return (await app.request('/webhook', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload })).status;
}

before(async () => {
  fake = await fakeSupabase(tables, [
    { id: 'user-reseller', email: 'reseller@example.test' }, { id: 'user-admin', email: 'admin@example.test' },
    { id: 'user-shop', email: 'shop@example.test' },
  ], { 'token-reseller': 'user-reseller', 'token-admin': 'user-admin', 'token-shop': 'user-shop' });
  fake.persist = true;
  fake.refuse = refuse;
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  // Aucun appel réel à Stripe : ses réponses sont simulées ici.
  (Stripe as any).StripeResource.prototype._makeRequest = async (...args: any[]) => {
    const [method, path] = args;
    const params = args.find((arg, index) => index > 1 && arg && typeof arg === 'object' && !Array.isArray(arg)) ?? {};
    return stripeRequest(method, String(path), params);
  };
  const [{ stripeWebhookRoutes }, { resellerRoutes }, { adminResellerRoutes }, { billingRoutes }] = await Promise.all([
    import('../api/routes/stripe-webhook'), import('../api/routes/reseller'), import('../api/routes/admin-resellers'),
    import('../api/routes/billing'),
  ]);
  app = new Hono().route('/webhook', stripeWebhookRoutes).route('/reseller', resellerRoutes).route('/admin', adminResellerRoutes).route('/billing', billingRoutes) as Hono;
});
after(() => fake.close());

beforeEach(() => {
  Object.assign(tables, {
    commerces: [
      { id: 'shop', user_id: 'user-shop', nom: 'Boutique', email: null, billing_status: 'unpaid', sms_credits: 10, stripe_customer_id: 'cus_shop', stripe_subscription_id: null },
      { id: 'shop-rm', user_id: 'user-rm', nom: 'Client revendeur', email: null, billing_status: 'active', actif: true, stripe_customer_id: 'cus_rm' },
    ],
    reseller_merchants: [{
      id: 'rm', reseller_id: 'reseller', merchant_id: 'shop-rm', payment_mode: 'stripe_direct', subscription_status: 'active',
      stripe_subscription_id: 'sub_rm', stripe_customer_id: 'cus_rm', plan: 'starter',
    }],
    resellers: [{ id: 'reseller', user_id: 'user-reseller', status: 'approved', currency: 'eur' }],
    stripe_events_processed: [], reseller_transactions: [], reseller_commissions: [], reseller_referrals: [], reseller_link_events: [],
  });
  for (const store of [subscriptions, invoices, lineItems, sessions]) for (const key of Object.keys(store)) delete store[key];
  subscription('sub_rm', { customer: 'cus_rm', metadata });
  stripeCalls = []; stripeDown = false; failTable = null;
});

function stripeRequest(method: string, path: string, params: any) {
  stripeCalls.push({ method, path, params });
  if (stripeDown) throw new Error('Stripe ne répond pas');
  const [, , kind, id, action, verb] = path.split('?')[0].split('/').map(decodeURIComponent);
  if (kind === 'subscriptions') {
    const sub = subscriptions[id!];
    if (!sub) throw Object.assign(new Error('No such subscription'), { code: 'resource_missing' });
    if (method === 'DELETE') {
      if (sub.status === 'canceled') throw Object.assign(new Error('No such subscription'), { code: 'resource_missing' });
      sub.status = 'canceled';
    }
    // Règle de la version de Stripe utilisée par le projet.
    if (method === 'POST' && params.payment_behavior === 'pending_if_incomplete' && params.metadata) {
      throw new Error('metadata is not supported with pending_if_incomplete');
    }
    if (method === 'POST' && params.items) {
      if (sub.cardDeclined) sub.pending_update = { subscription_items: params.items };
      else sub.items.data[0].price = { id: params.items[0].price, currency: 'eur' };
    }
    if (method === 'POST' && 'cancel_at_period_end' in params) sub.cancel_at_period_end = params.cancel_at_period_end;
    if (method === 'POST' && params.metadata) {
      if (sub.metadataDown) throw new Error('Stripe ne répond pas');
      sub.metadata = params.metadata;
    }
    if (method === 'POST' && 'pause_collection' in params) sub.pause_collection = params.pause_collection || null;
    return structuredClone(sub);
  }
  if (kind === 'invoices') return structuredClone(invoices[id!]);
  if (kind === 'checkout' && verb === 'line_items') return { data: lineItems[action] ?? [] };
  if (kind === 'checkout' && action) {
    if (verb === 'expire') sessions[action].status = 'expired';
    return structuredClone(sessions[action]);
  }
  if (kind === 'prices') return { id, metadata: {} };
  throw new Error(`appel Stripe non simulé : ${method} ${path}`);
}

const checkout = (extra: Row = {}) => ({
  id: 'cs_1', object: 'checkout.session', mode: 'subscription', customer: 'cus_shop', subscription: 'sub_1', created: 1,
  metadata: { commerce_id: 'shop', selected_plan: 'pro' }, ...extra,
});

test('un paiement refusé par la base est redemandé à Stripe, puis enregistré', async () => {
  subscription('sub_1');
  failTable = (write) => write.path === 'commerces' && write.body.plan === 'pro';
  assert.equal(await send('checkout.session.completed', checkout(), 'evt_paid'), 500);
  assert.deepEqual(tables.stripe_events_processed, []);
  failTable = null;
  assert.equal(await send('checkout.session.completed', checkout(), 'evt_paid'), 200);
  assert.equal(shop().billing_status, 'active');
  assert.equal(shop().plan, 'pro');
  assert.equal(shop().stripe_subscription_id, 'sub_1');
});

test('un abonnement annuel payé ouvre bien l’accès', async () => {
  process.env.STRIPE_PRICE_ID_PRO_ANNUEL_ONCE = 'price_pro_annual_fixture';
  const price = { id: 'price_pro_annual_fixture', currency: 'eur' };
  const annual = { selected_plan: 'pro', commerce_id: 'shop', billing_commitment: 'annual-recurring' };
  lineItems.cs_1 = [{ price }];
  const sub = subscription('sub_1', { metadata: annual, items: { data: [{ id: 'si', price }] } });
  assert.equal(await send('checkout.session.completed', checkout({ metadata: annual })), 200);
  assert.equal(await send('customer.subscription.created', sub), 200);
  assert.deepEqual([shop().billing_status, shop().plan, shop().billing_interval, shop().billing_commitment], ['active', 'pro', 'year', 'annual-12m-once']);
});

test('un achat Fidelopass sans commerce retrouvé reste en échec chez Stripe', async () => {
  subscription('sub_1');
  assert.equal(await send('checkout.session.completed', checkout({ metadata: { commerce_id: 'inconnu', selected_plan: 'pro' } })), 500);
  assert.deepEqual(tables.stripe_events_processed, []);
});

test('un paiement étranger à Fidelopass sur le même compte Stripe est ignoré', async () => {
  assert.equal(await send('checkout.session.completed', checkout({ metadata: {}, customer: null, subscription: null, mode: 'payment' })), 200);
});

test('les crédits SMS sont ajoutés une seule fois, même si Stripe insiste', async () => {
  const { loadPriceIds } = await import('../api/services/stripe-billing');
  process.env.STRIPE_PRICE_ID_SMS_500 = 'price_sms_500_fixture';
  assert.equal(loadPriceIds().sms_500, 'price_sms_500_fixture');
  lineItems.cs_1 = [{ price: { id: 'price_sms_500_fixture' } }];
  const session = checkout({ mode: 'payment', subscription: null, metadata: { commerce_id: 'shop' } });
  // La base tombe juste après l'ajout, au moment de noter l'événement.
  failTable = (write) => write.path === 'stripe_events_processed' && write.body?.event_id === 'evt_sms';
  assert.equal(await send('checkout.session.completed', session, 'evt_sms'), 500);
  failTable = null;
  assert.equal(await send('checkout.session.completed', session, 'evt_sms'), 200);
  assert.equal(await send('checkout.session.completed', session, 'evt_sms_bis'), 200);
  assert.equal(shop().sms_credits, 510);
});

test('des crédits SMS refusés par la base sont bien ajoutés au second envoi', async () => {
  process.env.STRIPE_PRICE_ID_SMS_500 = 'price_sms_500_fixture';
  lineItems.cs_1 = [{ price: { id: 'price_sms_500_fixture' } }];
  const session = checkout({ mode: 'payment', subscription: null, metadata: { commerce_id: 'shop' } });
  failTable = (write) => write.path === 'commerces' && 'sms_credits' in write.body;
  assert.equal(await send('checkout.session.completed', session, 'evt_sms'), 500);
  assert.equal(shop().sms_credits, 10);
  failTable = null;
  assert.equal(await send('checkout.session.completed', session, 'evt_sms'), 200);
  assert.equal(shop().sms_credits, 510);
});

test('un message Stripe en retard ne remplace pas l’état actuel', async () => {
  const old = structuredClone(subscription('sub_1', { status: 'past_due' }));
  subscription('sub_1', { status: 'active' });
  assert.equal(await send('customer.subscription.updated', old), 200);
  assert.equal(shop().billing_status, 'active');
  invoices.in_1 = { id: 'in_1', status: 'paid' };
  assert.equal(await send('invoice.payment_failed', { id: 'in_1', status: 'open', customer: 'cus_shop', currency: 'eur' }), 200);
  assert.equal(shop().billing_status, 'active');
  invoices.in_1.status = 'open';
  assert.equal(await send('invoice.payment_failed', { id: 'in_1', status: 'open', customer: 'cus_shop', currency: 'eur' }), 200);
  assert.equal(shop().billing_status, 'past_due');
});

test('la fin d’un ancien abonnement ne coupe pas le nouveau', async () => {
  Object.assign(shop(), { stripe_subscription_id: 'sub_new', billing_status: 'active' });
  assert.equal(await send('customer.subscription.deleted', subscription('sub_old', { status: 'canceled' })), 200);
  assert.equal(shop().billing_status, 'active');
  shop().stripe_subscription_id = 'sub_old';
  assert.equal(await send('customer.subscription.deleted', subscriptions.sub_old), 200);
  assert.equal(shop().billing_status, 'canceled');
});

test('un ancien abonnement impayé ne touche pas au nouveau', async () => {
  Object.assign(shop(), { stripe_subscription_id: 'sub_new', billing_status: 'active' });
  subscription('sub_new');
  const old = subscription('sub_old', { status: 'unpaid' });
  invoices.in_old = { id: 'in_old', status: 'open' };
  const failed = { id: 'in_old', customer: 'cus_shop', currency: 'eur', subscription: 'sub_old' };
  assert.equal(await send('customer.subscription.updated', old), 200);
  assert.equal(await send('invoice.payment_failed', failed), 200);
  // Même chose quand le commerce n'est retrouvé que par l'abonnement.
  assert.equal(await send('invoice.payment_failed', { ...failed, customer: 'cus_autre' }), 200);
  assert.equal(await send('checkout.session.completed', checkout({ subscription: 'sub_old' })), 200);
  assert.deepEqual([shop().billing_status, shop().stripe_subscription_id], ['active', 'sub_new']);
  // Une vieille facture enfin réglée ne rouvre pas un abonnement actuel impayé.
  shop().billing_status = 'past_due';
  subscriptions.sub_old.status = 'active';
  assert.equal(await send('invoice.payment_succeeded', { ...failed, amount_paid: 100 }), 200);
  assert.equal(shop().billing_status, 'past_due');

  merchant().stripe_subscription_id = 'sub_rm_new';
  assert.equal(await send('customer.subscription.updated', subscription('sub_rm', { status: 'unpaid', customer: 'cus_rm', metadata })), 200);
  assert.deepEqual([merchant().subscription_status, shop('shop-rm').actif], ['active', true]);
});

test('un nouvel abonnement actif remplace bien l’ancien', async () => {
  Object.assign(shop(), { stripe_subscription_id: 'sub_old', billing_status: 'past_due' });
  assert.equal(await send('customer.subscription.created', subscription('sub_new', { status: 'trialing' })), 200);
  assert.deepEqual([shop().billing_status, shop().stripe_subscription_id], ['trialing', 'sub_new']);
});

test('un abonnement jamais payé ne bloque pas les messages de Stripe', async () => {
  assert.equal(await send('customer.subscription.created', subscription('sub_1', { status: 'incomplete' })), 200);
  assert.equal(shop().billing_status, 'unpaid');
  assert.equal(await send('customer.subscription.created', subscription('sub_rm', { status: 'incomplete', customer: 'cus_rm', metadata })), 200);
});

const asReseller = { Authorization: 'Bearer token-reseller' };
const suspend = () => app.request('/reseller/merchants/rm/cancel', json({ suspend: true }, asReseller));
const resume = () => app.request('/reseller/merchants/rm/resume', json({}, asReseller));

test('suspendre un commerçant arrête aussi ses prélèvements, et rien ne le réactive', async () => {
  assert.equal((await suspend()).status, 200);
  assert.deepEqual(subscriptions.sub_rm.pause_collection, { behavior: 'void' });
  assert.equal(merchant().subscription_status, 'suspended');
  assert.equal(shop('shop-rm').actif, false);
  // Stripe garde l'abonnement « actif » pendant la pause, et une ancienne facture peut encore être réglée.
  assert.equal(await send('customer.subscription.updated', subscriptions.sub_rm), 200);
  for (const link of [{ subscription: 'sub_rm' }, { parent: { subscription_details: { subscription: 'sub_rm' } } }]) {
    assert.equal(await send('invoice.payment_succeeded', { id: 'in_rm', customer: 'cus_rm', currency: 'eur', amount_paid: 9900, ...link }), 200);
  }
  assert.equal(merchant().subscription_status, 'suspended');
  assert.equal(shop('shop-rm').billing_status, 'past_due');
  assert.equal(shop('shop-rm').actif, false);
});

test('un ancien dossier revendeur ne coupe pas un commerce passé sur un autre abonnement', async () => {
  Object.assign(shop('shop-rm'), { stripe_subscription_id: 'sub_new', billing_status: 'active', actif: true });
  const invoice = { id: 'in_rm', customer: 'cus_rm', currency: 'eur', subscription: 'sub_rm' };
  invoices.in_rm = { id: 'in_rm', status: 'open' };
  subscriptions.sub_rm.status = 'past_due';
  assert.equal(await send('invoice.payment_failed', invoice), 200);
  subscriptions.sub_rm.status = 'canceled';
  assert.equal(await send('customer.subscription.deleted', subscriptions.sub_rm), 200);
  assert.equal(merchant().subscription_status, 'cancelled');
  assert.deepEqual([shop('shop-rm').billing_status, shop('shop-rm').actif, shop('shop-rm').stripe_subscription_id], ['active', true, 'sub_new']);
});

test('suspendre un commerçant qui n’a pas encore payé ferme son lien de paiement', async () => {
  Object.assign(merchant(), { stripe_subscription_id: null, stripe_checkout_session_id: 'cs_open', subscription_status: 'incomplete' });
  sessions.cs_open = { id: 'cs_open', status: 'open', subscription: null };
  assert.equal((await suspend()).status, 200);
  assert.equal(sessions.cs_open.status, 'expired');
  // Paiement validé juste avant, message de Stripe pas encore arrivé : l'abonnement est mis en pause.
  sessions.cs_open = { id: 'cs_open', status: 'complete', subscription: 'sub_rm' };
  assert.equal((await suspend()).status, 200);
  assert.deepEqual(subscriptions.sub_rm.pause_collection, { behavior: 'void' });
});

test('si Stripe refuse la pause, la suspension est signalée en échec', async () => {
  stripeDown = true;
  assert.equal((await suspend()).status, 400);
  assert.equal(merchant().subscription_status, 'active');
  assert.equal(shop('shop-rm').actif, true);
});

test('réactiver un commerçant relance son abonnement et son accès', async () => {
  assert.equal((await resume()).status, 400);
  await suspend();
  assert.equal((await app.request('/reseller/merchants/rm/checkout', json({}, asReseller))).status, 400);
  assert.equal((await resume()).status, 200);
  assert.equal(subscriptions.sub_rm.pause_collection, null);
  assert.equal(merchant().subscription_status, 'active');
  assert.equal(shop('shop-rm').billing_status, 'active');
  assert.equal(shop('shop-rm').actif, true);
});

test('un abonnement terminé pendant la suspension ne peut pas être réactivé', async () => {
  await suspend();
  subscriptions.sub_rm.status = 'canceled';
  assert.equal((await resume()).status, 400);
  assert.equal(shop('shop-rm').actif, false);
  // Il doit rester une issue : annuler ici, même si Stripe l'a déjà fait.
  assert.equal((await app.request('/reseller/merchants/rm/cancel', json({ suspend: false }, asReseller))).status, 200);
  assert.equal(merchant().subscription_status, 'cancelled');
});

test('suspendre un revendeur et ses clients arrête chaque prélèvement, sans toucher aux clients annulés', async () => {
  tables.reseller_merchants.push({ id: 'rm-old', reseller_id: 'reseller', merchant_id: null, subscription_status: 'cancelled', stripe_subscription_id: 'sub_gone' });
  const id = '00000000-0000-4000-8000-0000000000aa';
  tables.resellers[0].id = id;
  for (const row of tables.reseller_merchants) row.reseller_id = id;
  const run = () => app.request(`/admin/${id}/suspend`, json({ suspend_merchants: true }));
  stripeDown = true;
  assert.equal((await run()).status, 502);
  assert.equal(merchant().subscription_status, 'active');
  stripeDown = false;
  assert.equal((await run()).status, 200);
  assert.deepEqual(subscriptions.sub_rm.pause_collection, { behavior: 'void' });
  assert.equal(merchant().subscription_status, 'suspended');
  assert.equal(merchant('rm-old').subscription_status, 'cancelled');
});

const changePlan = () => app.request('/billing/change-plan', json({ plan: 'pro', interval: 'monthly' }, { Authorization: 'Bearer token-shop' }));
function starter(extra: Row = {}) {
  process.env.STRIPE_PRICE_ID_STARTER_MENSUEL = 'price_starter_fixture';
  process.env.STRIPE_PRICE_ID_PRO_MENSUEL = 'price_pro_fixture';
  Object.assign(shop(), { plan: 'starter', billing_status: 'active', stripe_subscription_id: 'sub_1' });
  return subscription('sub_1', {
    metadata: { commerce_id: 'shop', selected_plan: 'starter', billing_commitment: 'monthly-flex' },
    items: { data: [{ id: 'si', price: { id: 'price_starter_fixture', currency: 'eur' } }] }, ...extra,
  });
}

test('un commerçant change de forfait', async () => {
  const sub = starter();
  const response = await changePlan();
  assert.equal(response.status, 200, await response.text());
  assert.equal(shop().plan, 'pro');
  assert.equal(shop().stripe_price_id, 'price_pro_fixture');
  assert.equal(sub.metadata.selected_plan, 'pro');
  assert.equal(sub.metadata.commerce_id, 'shop');
});

test('un changement de forfait non payé ne donne pas le nouveau forfait', async () => {
  const sub = starter({ cardDeclined: true, latest_invoice: { id: 'in_1', hosted_invoice_url: 'https://invoice.stripe.com/fixture' } });
  const response = await changePlan();
  assert.equal(response.status, 402);
  assert.deepEqual([(await response.json()).payment_url, shop().plan, sub.metadata.selected_plan], ['https://invoice.stripe.com/fixture', 'starter', 'starter']);
  // La facture refusée ne coupe pas l'accès : l'ancien forfait est toujours payé.
  invoices.in_1 = { id: 'in_1', status: 'open' };
  const refused = { id: 'in_1', customer: 'cus_shop', currency: 'eur', subscription: 'sub_1', billing_reason: 'subscription_update' };
  assert.equal(await send('invoice.payment_failed', refused), 200);
  assert.deepEqual([shop().billing_status, shop().plan], ['active', 'starter']);
  // Un vrai renouvellement impayé, lui, reste signalé.
  sub.status = 'past_due';
  assert.equal(await send('invoice.payment_failed', { ...refused, billing_reason: 'subscription_cycle' }), 200);
  assert.equal(shop().billing_status, 'past_due');
  sub.status = 'active';
  // Payé plus tard : Stripe applique le tarif, mais les notes de l'abonnement sont encore les anciennes.
  sub.items.data[0].price = { id: 'price_pro_fixture', currency: 'eur' };
  assert.equal(await send('customer.subscription.updated', { id: 'sub_1' }), 200);
  assert.equal(shop().plan, 'pro');
});

test('le nouveau forfait est enregistré même si Stripe tombe en panne à la fin', async () => {
  starter({ metadataDown: true });
  assert.equal((await changePlan()).status, 200);
  assert.equal(shop().plan, 'pro');
});

test('programmer l’arrêt garde l’accès déjà payé, mais n’en ouvre pas sur un paiement refusé', async () => {
  const headers = { Authorization: 'Bearer token-shop' };
  const status = async () => (await (await app.request('/billing/status', { headers })).json()).data;
  const end = Math.floor(Date.now() / 1000) + 20 * 86400;
  const sub = starter();
  sub.items.data[0].current_period_end = end;
  assert.equal((await app.request('/billing/cancel', { method: 'POST', headers })).status, 200);
  assert.deepEqual([(await status()).has_access, (await status()).billing_cancel_at_period_end], [true, true]);
  // Même demande après un renouvellement refusé.
  sub.status = 'past_due';
  sub.cancel_at_period_end = false;
  shop().billing_status = 'past_due';
  assert.equal((await app.request('/billing/cancel', { method: 'POST', headers })).status, 200);
  assert.equal(shop().billing_cancel_at_period_end, true);
  assert.deepEqual([(await status()).has_access, (await status()).billing_status], [false, 'past_due']);
  // Facture réglée : l'accès revient, jusqu'à la date d'arrêt.
  sub.status = 'active';
  assert.equal(await send('customer.subscription.updated', { id: 'sub_1' }), 200);
  assert.deepEqual([(await status()).has_access, (await status()).billing_cancel_at_period_end], [true, true]);
});
