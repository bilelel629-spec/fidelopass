import { Hono } from 'hono';
import type { ApiEnv } from '../types';
import { z } from 'zod';
import { createServiceClient } from '../../src/lib/supabase';
import { authMiddleware } from '../middleware/auth';
import { paidMiddleware } from '../middleware/paid';
import { getPlanLimits, normalizePlan } from './commerces';
import { sendPersonalizedPushNotifications } from '../services/push';
import { pushApplePassUpdate } from '../services/apple-wallet';
import { sendGoogleWalletMessage } from '../services/google-wallet';
import { sendSMS, personnaliserMessage } from '../../src/lib/brevo-sms';
import { readRequestedPointVenteId, resolveCommerceAndPointVente } from '../utils/point-vente';
import { getEffectivePlanRaw } from '../utils/effective-plan';
import { rateLimit } from '../middleware/rate-limit';
import { countGroups, loadAudience, narrowAudience, readGroupCartes, type AppleRegistration, type Audience, type WebPushSubscriptionRow } from '../services/message-audience';
import { CUSTOMER_GROUPS } from '../services/customer-insights';
import { runLimited } from '../utils/run-limited';
import { googleReviewLink } from '../../src/lib/google-review';

const PUBLIC_SITE_URL_NOTIF = (process.env.PUBLIC_SITE_URL ?? 'https://www.fidelopass.com').replace(/\/$/, '');
const BIRTHDAY_TIMEZONE = 'Europe/Paris';
const BIRTHDAY_SEND_HOUR = 10;
const DEFAULT_BIRTHDAY_PUSH_TITLE = 'Joyeux anniversaire 🎉';
const DEFAULT_BIRTHDAY_PUSH_MESSAGE = 'Votre bonus anniversaire est disponible sur votre carte Fidelopass.';
const WALLET_ICON_PREFRESH_DELAY_MS = 2500;
const EXTERNAL_CONCURRENCY = 25;
/** Sans la liste des destinataires : elle peut contenir des milliers de clients. */
const NOTIFICATION_COLUMNS = 'id, commerce_id, point_vente_id, titre, message, type, groupe, nb_destinataires, nb_delivrees, created_at';

export const notificationsRoutes = new Hono<ApiEnv>();

notificationsRoutes.use('*', authMiddleware);
notificationsRoutes.use('*', paidMiddleware);

type CommerceFlags = {
  review_auto_enabled?: boolean | null;
  sms_review_enabled?: boolean | null;
  sms_credits?: number | null;
};

type BirthdaySettingsRow = {
  id: string;
  birthday_auto_enabled?: boolean | null;
  birthday_reward_value?: number | null;
  birthday_push_title?: string | null;
  birthday_push_message?: string | null;
};

function webPushTargets(rows: WebPushSubscriptionRow[], clickUrlForRow: (row: WebPushSubscriptionRow) => string) {
  return rows.map((row) => ({
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    clickUrl: clickUrlForRow(row),
  }));
}

async function disableInvalidWebPushSubscriptions(
  db: ReturnType<typeof createServiceClient>,
  endpoints: string[],
  commerceId: string,
) {
  if (endpoints.length === 0) return;
  await db
    .from('web_push_subscriptions')
    .update({
      enabled: false,
      last_error_at: new Date().toISOString(),
      last_error: 'invalid-subscription',
      updated_at: new Date().toISOString(),
    })
    .in('endpoint', endpoints)
    .eq('commerce_id', commerceId);
}

async function markSuccessfulWebPushSubscriptions(
  db: ReturnType<typeof createServiceClient>,
  endpoints: string[],
  commerceId: string,
) {
  if (endpoints.length === 0) return;
  await db
    .from('web_push_subscriptions')
    .update({
      last_success_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .in('endpoint', endpoints)
    .eq('commerce_id', commerceId);
}

/** Réveille les cartes iPhone. Renvoie les clients dont le téléphone a accepté le message. */
async function pushAppleRegistrations(registrations: AppleRegistration[], logScope: string): Promise<Set<string>> {
  const passTypeId = process.env.APPLE_PASS_TYPE_ID ?? '';
  const delivered = new Set<string>();
  const byPhone = new Map<string, AppleRegistration[]>();
  for (const row of registrations) byPhone.set(row.push_token, [...(byPhone.get(row.push_token) ?? []), row]);
  await runLimited([...byPhone.values()], EXTERNAL_CONCURRENCY, async (rows) => {
    try {
      await pushApplePassUpdate(rows[0].push_token, passTypeId || rows[0].pass_type_identifier);
      rows.forEach((row) => delivered.add(row.client_id));
    } catch (error) {
      console.error(`[${logScope}]`, error);
    }
  });
  return delivered;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getReviewAutoEnabled(flags: CommerceFlags | null): boolean {
  if (!flags) return false;
  return Boolean(flags.review_auto_enabled ?? flags.sms_review_enabled ?? false);
}

async function loadCommerceFlags(db: ReturnType<typeof createServiceClient>, commerceId: string): Promise<CommerceFlags | null> {
  const { data, error } = await db
    .from('commerces')
    .select('*')
    .eq('id', commerceId)
    .maybeSingle();

  if (error || !data) return null;
  return data as CommerceFlags;
}

async function persistReviewAutoEnabled(
  db: ReturnType<typeof createServiceClient>,
  commerceId: string,
  enabled: boolean,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const attempts: Array<Record<string, unknown>> = [
    { review_auto_enabled: enabled, sms_review_enabled: enabled },
    { review_auto_enabled: enabled },
    { sms_review_enabled: enabled },
  ];

  let lastErrorMessage = 'Impossible de mettre à jour le réglage.';

  for (const patch of attempts) {
    const { error } = await db
      .from('commerces')
      .update(patch)
      .eq('id', commerceId);

    if (!error) return { ok: true };

    lastErrorMessage = error.message ?? lastErrorMessage;
    const isUnknownColumn =
      /column/i.test(lastErrorMessage)
      || /does not exist/i.test(lastErrorMessage)
      || /schema cache/i.test(lastErrorMessage);

    if (!isUnknownColumn) break;
  }

  return { ok: false, message: lastErrorMessage };
}

function getBirthdayDefaultMessage(carteName?: string | null): string {
  if (!carteName) return DEFAULT_BIRTHDAY_PUSH_MESSAGE;
  return `Votre bonus anniversaire est disponible sur ${carteName}.`;
}

async function readReviewCard(db: ReturnType<typeof createServiceClient>, commerceId: string, pointVenteId: string) {
  const { data } = await db
    .from('cartes')
    .select('id, google_maps_url')
    .eq('commerce_id', commerceId)
    .eq('point_vente_id', pointVenteId)
    .eq('actif', true)
    .maybeSingle();
  return data as { id: string; google_maps_url: string | null } | null;
}

/** GET /api/notifications/review-reminder-settings — Réglage push auto avis Google (+1h) */
notificationsRoutes.get('/review-reminder-settings', async (c) => {
  const userId = c.get('userId') as string;
  const db = createServiceClient();
  const requestedPointVenteId = readRequestedPointVenteId(c);
  const { commerce, pointVente } = await resolveCommerceAndPointVente(
    db,
    userId,
    requestedPointVenteId,
    'id, plan, plan_override',
  );

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  const [flags, carte] = await Promise.all([
    loadCommerceFlags(db, commerce.id),
    readReviewCard(db, commerce.id, pointVente.id),
  ]);
  const effectivePlan = getEffectivePlanRaw(commerce);
  const planLimits = getPlanLimits(effectivePlan);
  const normalizedPlan = normalizePlan(effectivePlan);
  return c.json({
    data: {
      enabled: getReviewAutoEnabled(flags),
      has_active_card: Boolean(carte),
      google_maps_url: carte?.google_maps_url ?? null,
      plan: normalizedPlan,
      raw_plan: commerce.plan ?? 'starter',
      plan_override: commerce.plan_override ?? null,
      is_pro: Boolean(planLimits.avisGoogle),
      delay_minutes: 60,
    },
  });
});

/** PATCH /api/notifications/review-reminder-settings — Active/désactive le push auto avis Google (+1h) */
notificationsRoutes.patch('/review-reminder-settings', async (c) => {
  const userId = c.get('userId') as string;
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({
    enabled: z.boolean().optional(),
    google_maps_url: z.string().max(500).optional(),
  }).refine((data) => Object.keys(data).length > 0, { message: 'Aucune donnée à mettre à jour.' }).safeParse(body);
  const requestedPointVenteId = readRequestedPointVenteId(c);

  if (!parsed.success) {
    return c.json({ error: parsed.error.errors[0]?.message ?? 'Données invalides' }, 400);
  }

  const db = createServiceClient();
  const { commerce, pointVente } = await resolveCommerceAndPointVente(db, userId, requestedPointVenteId, 'id, plan, plan_override');

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  const planLimits = getPlanLimits(getEffectivePlanRaw(commerce));
  if (!planLimits.avisGoogle) {
    return c.json({ error: 'Cette automatisation est réservée au plan Pro.' }, 403);
  }

  const carte = await readReviewCard(db, commerce.id, pointVente.id);
  if (!carte) return c.json({ error: 'Créez d’abord la carte de ce point de vente.' }, 404);

  let link = carte.google_maps_url;
  if (parsed.data.google_maps_url !== undefined) {
    link = googleReviewLink(parsed.data.google_maps_url);
    if (!link) return c.json({ error: 'Ce lien ne mène pas à Google. Copiez-le depuis votre fiche Google.' }, 400);
  }
  if (parsed.data.enabled && !link) return c.json({ error: 'Ajoutez d’abord le lien de votre fiche Google.' }, 400);

  if (link !== carte.google_maps_url) {
    const { error } = await db
      .from('cartes')
      .update({ google_maps_url: link, updated_at: new Date().toISOString() })
      .eq('id', carte.id)
      .eq('commerce_id', commerce.id);
    if (error) {
      console.error('[review settings]', error);
      return c.json({ error: 'Le lien n’a pas été enregistré. Réessayez.' }, 500);
    }
  }
  if (parsed.data.enabled !== undefined) {
    const writeResult = await persistReviewAutoEnabled(db, commerce.id, parsed.data.enabled);
    if (!writeResult.ok) {
      console.error('[review settings]', writeResult.message);
      return c.json({ error: 'Le réglage n’a pas été enregistré. Réessayez.' }, 500);
    }
  }

  return c.json({ ok: true, data: { ...parsed.data, google_maps_url: link, delay_minutes: 60 } });
});

/** GET /api/notifications/birthday-settings — Réglage auto anniversaire (jour J à 10h) */
notificationsRoutes.get('/birthday-settings', async (c) => {
  const userId = c.get('userId') as string;
  const db = createServiceClient();
  const requestedPointVenteId = readRequestedPointVenteId(c);
  const { commerce, pointVente } = await resolveCommerceAndPointVente(
    db,
    userId,
    requestedPointVenteId,
    'id, plan, plan_override',
  );

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  const effectivePlan = getEffectivePlanRaw(commerce);
  const planLimits = getPlanLimits(effectivePlan);
  const normalizedPlan = normalizePlan(effectivePlan);

  let carte: Record<string, unknown> | null = null;
  const birthdaySelect = await db
    .from('cartes')
    .select('id, nom, type, birthday_auto_enabled, birthday_reward_value, birthday_push_title, birthday_push_message')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .eq('actif', true)
    .maybeSingle();

  if (birthdaySelect.error && /column|does not exist|schema cache/i.test(birthdaySelect.error.message ?? '')) {
    const fallback = await db
      .from('cartes')
      .select('id, nom')
      .eq('commerce_id', commerce.id)
      .eq('point_vente_id', pointVente.id)
      .eq('actif', true)
      .maybeSingle();
    carte = (fallback.data as Record<string, unknown> | null) ?? null;
  } else {
    carte = (birthdaySelect.data as Record<string, unknown> | null) ?? null;
  }

  const row = (carte ?? null) as BirthdaySettingsRow | null;
  const defaultMessage = getBirthdayDefaultMessage((carte as { nom?: string | null } | null)?.nom ?? null);

  return c.json({
    data: {
      enabled: Boolean(row?.birthday_auto_enabled ?? false),
      type: (carte as { type?: string } | null)?.type ?? 'tampons',
      reward_value: Number(row?.birthday_reward_value ?? 1),
      push_title: row?.birthday_push_title ?? DEFAULT_BIRTHDAY_PUSH_TITLE,
      push_message: row?.birthday_push_message ?? defaultMessage,
      plan: normalizedPlan,
      raw_plan: commerce.plan ?? 'starter',
      plan_override: commerce.plan_override ?? null,
      is_pro: Boolean(planLimits.anniversaire),
      schedule: {
        timezone: BIRTHDAY_TIMEZONE,
        hour: BIRTHDAY_SEND_HOUR,
      },
      has_active_card: Boolean(carte),
    },
  });
});

/** PATCH /api/notifications/birthday-settings — Active/désactive + configure anniversaire */
notificationsRoutes.patch('/birthday-settings', async (c) => {
  const userId = c.get('userId') as string;
  const body = await c.req.json().catch(() => null);
  const schema = z.object({
    enabled: z.boolean().optional(),
    reward_value: z.number().int().min(1).max(50).optional(),
    push_title: z.string().max(80).nullable().optional(),
    push_message: z.string().max(180).nullable().optional(),
  }).refine((data) => Object.keys(data).length > 0, {
    message: 'Aucune donnée à mettre à jour.',
  });
  const parsed = schema.safeParse(body);
  const requestedPointVenteId = readRequestedPointVenteId(c);

  if (!parsed.success) {
    return c.json({ error: parsed.error.errors[0]?.message ?? 'Données invalides' }, 400);
  }

  const db = createServiceClient();
  const { commerce, pointVente } = await resolveCommerceAndPointVente(
    db,
    userId,
    requestedPointVenteId,
    'id, plan, plan_override',
  );

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  const planLimits = getPlanLimits(getEffectivePlanRaw(commerce));
  if (!planLimits.anniversaire) {
    return c.json({ error: 'Cette automatisation est réservée au plan Pro.' }, 403);
  }

  const cardRead = await db
    .from('cartes')
    .select('id, nom, birthday_reward_value')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .eq('actif', true)
    .maybeSingle();

  let carte = cardRead.data as ({ id: string; nom?: string | null; birthday_reward_value?: number | null } | null);
  if (!carte && cardRead.error && /column|does not exist|schema cache/i.test(cardRead.error.message ?? '')) {
    const fallback = await db
      .from('cartes')
      .select('id, nom')
      .eq('commerce_id', commerce.id)
      .eq('point_vente_id', pointVente.id)
      .eq('actif', true)
      .maybeSingle();
    carte = fallback.data as ({ id: string; nom?: string | null; birthday_reward_value?: number | null } | null);
  }

  if (!carte) {
    return c.json({ error: 'Aucune carte active sur ce point de vente.' }, 404);
  }

  const nextTitle = parsed.data.push_title === undefined
    ? undefined
    : (parsed.data.push_title ?? DEFAULT_BIRTHDAY_PUSH_TITLE);
  const nextMessage = parsed.data.push_message === undefined
    ? undefined
    : (parsed.data.push_message ?? getBirthdayDefaultMessage((carte as { nom?: string | null }).nom ?? null));
  const nextRewardValue = parsed.data.reward_value ?? (carte as { birthday_reward_value?: number | null }).birthday_reward_value ?? 1;

  const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.enabled !== undefined) payload.birthday_auto_enabled = parsed.data.enabled;
  if (nextRewardValue !== undefined) payload.birthday_reward_value = nextRewardValue;
  if (nextTitle !== undefined) payload.birthday_push_title = nextTitle;
  if (nextMessage !== undefined) payload.birthday_push_message = nextMessage;

  const { data: updated, error: updateError } = await db
    .from('cartes')
    .update(payload)
    .eq('id', carte.id)
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .select('birthday_auto_enabled, birthday_reward_value, birthday_push_title, birthday_push_message')
    .single();

  if (updateError) {
    const updateMessage = updateError.message ?? 'Impossible de mettre à jour le réglage anniversaire.';
    if (/column|does not exist|schema cache/i.test(updateMessage)) {
      return c.json({
        error: `Impossible de mettre à jour le réglage anniversaire (${updateMessage}). Vérifiez que la migration Supabase 014 est bien appliquée.`,
      }, 500);
    }
    return c.json({ error: updateMessage }, 500);
  }

  return c.json({
    ok: true,
    data: {
      enabled: Boolean(updated?.birthday_auto_enabled ?? false),
      reward_value: Number(updated?.birthday_reward_value ?? 1),
      push_title: updated?.birthday_push_title ?? DEFAULT_BIRTHDAY_PUSH_TITLE,
      push_message: updated?.birthday_push_message ?? getBirthdayDefaultMessage((carte as { nom?: string | null }).nom ?? null),
      schedule: {
        timezone: BIRTHDAY_TIMEZONE,
        hour: BIRTHDAY_SEND_HOUR,
      },
    },
  });
});

/** GET /api/notifications/push-icon-settings — Couleur de fond du logo push */
notificationsRoutes.get('/push-icon-settings', async (c) => {
  const userId = c.get('userId') as string;
  const db = createServiceClient();
  const requestedPointVenteId = readRequestedPointVenteId(c);
  const { commerce, pointVente } = await resolveCommerceAndPointVente(
    db,
    userId,
    requestedPointVenteId,
    'id, plan, plan_override',
  );

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  const { data: cartes } = await db
    .from('cartes')
    .select('id, couleur_fond, push_icon_bg_color, updated_at')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .order('updated_at', { ascending: false });

  const carte = (cartes ?? [])[0] ?? null;

  const rawPushColor = (carte as { push_icon_bg_color?: string | null } | null)?.push_icon_bg_color;
  const cardBgColor = (carte as { couleur_fond?: string | null } | null)?.couleur_fond;
  const isCustomPushColor = Boolean(rawPushColor && rawPushColor.toLowerCase() !== '#6366f1');
  const pushIconBgColor = isCustomPushColor
    ? rawPushColor
    : (cardBgColor ?? '#6366f1');

  return c.json({
    data: {
      has_active_card: Boolean(carte),
      cards_count: (cartes ?? []).length,
      point_vente_id: pointVente.id,
      mode: isCustomPushColor ? 'custom' : 'auto',
      couleur_fond: cardBgColor ?? '#6366f1',
      stored_push_icon_bg_color: isCustomPushColor ? rawPushColor : null,
      push_icon_bg_color: pushIconBgColor,
    },
  });
});

/** PATCH /api/notifications/push-icon-settings — Met à jour la couleur de fond du logo push */
notificationsRoutes.patch('/push-icon-settings', async (c) => {
  const userId = c.get('userId') as string;
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({
    push_icon_bg_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable(),
  }).safeParse(body);
  const requestedPointVenteId = readRequestedPointVenteId(c);

  if (!parsed.success) {
    return c.json({ error: parsed.error.errors[0]?.message ?? 'Couleur invalide.' }, 400);
  }

  const db = createServiceClient();
  const { commerce, pointVente } = await resolveCommerceAndPointVente(
    db,
    userId,
    requestedPointVenteId,
    'id, plan, plan_override',
  );

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  const { data: cartes } = await db
    .from('cartes')
    .select('id')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id);

  const carteIds = (cartes ?? []).map((row) => row.id).filter(Boolean);
  if (!carteIds.length) return c.json({ error: 'Aucune carte active sur ce point de vente.' }, 404);

  const { error } = await db
    .from('cartes')
    .update({
      push_icon_bg_color: parsed.data.push_icon_bg_color,
      updated_at: new Date().toISOString(),
    })
    .in('id', carteIds)
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id);

  if (error) return c.json({ error: 'Impossible de mettre à jour la couleur.' }, 500);

  let appleRefreshSent = 0;

  const { data: appleClients, error: appleClientsError } = await db
    .from('clients')
    .select('id')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .not('apple_pass_serial', 'is', null);

  if (appleClientsError) {
    console.error('[push-icon-settings clients]', appleClientsError);
  } else if ((appleClients ?? []).length > 0) {
    const clientIds = (appleClients ?? []).map((client) => client.id).filter(Boolean);
    const { data: registrations, error: registrationsError } = await db
      .from('apple_pass_registrations')
      .select('client_id, push_token, pass_type_identifier')
      .in('client_id', clientIds);

    if (registrationsError) {
      console.error('[push-icon-settings registrations]', registrationsError);
    } else {
      const passTypeId = process.env.APPLE_PASS_TYPE_ID ?? '';
      const uniqueRegistrations = Array.from(
        new Map((registrations ?? []).map((registration) => [registration.push_token, registration])).values(),
      );
      const refreshResults = await Promise.allSettled(
        uniqueRegistrations.map((registration) => pushApplePassUpdate(
          registration.push_token,
          passTypeId || registration.pass_type_identifier,
        )),
      );
      appleRefreshSent = refreshResults.filter((result) => result.status === 'fulfilled').length;

      for (const result of refreshResults) {
        if (result.status === 'rejected') {
          console.error('[push-icon-settings apple refresh]', result.reason);
        }
      }
    }
  }

  return c.json({
    ok: true,
    data: {
      push_icon_bg_color: parsed.data.push_icon_bg_color,
      mode: parsed.data.push_icon_bg_color ? 'custom' : 'auto',
      updated_cards_count: carteIds.length,
      point_vente_id: pointVente.id,
      apple_refresh_sent: appleRefreshSent,
    },
  });
});

/** GET /api/notifications/summary — Résumé des canaux réellement disponibles */
notificationsRoutes.get('/summary', async (c) => {
  const userId = c.get('userId') as string;
  const db = createServiceClient();
  const requestedPointVenteId = readRequestedPointVenteId(c);
  const { commerce, pointVente } = await resolveCommerceAndPointVente(db, userId, requestedPointVenteId, 'id, plan, plan_override');

  if (!commerce || !pointVente) {
    return c.json({
      data: {
        reachable: 0,
        web_push_ready: 0,
        wallet_ready: 0,
      },
    });
  }

  try {
    const audience = await loadAudience(db, commerce.id, pointVente.id);
    const targeting = getPlanLimits(getEffectivePlanRaw(commerce)).pushCiblees;
    const webClients = new Set(audience.web.map((row) => row.client_id)).size;
    return c.json({
      data: {
        reachable: audience.clientIds.size,
        web_push_ready: webClients,
        wallet_ready: audience.clientIds.size - webClients,
        targeting,
        groups: targeting ? await countGroups(db, audience, commerce.id, pointVente.id) : null,
      },
    });
  } catch (error) {
    console.error('[notifications summary]', error);
    return c.json({ error: 'Vos clients ne peuvent pas être comptés pour le moment.' }, 500);
  }
});

/** GET /api/notifications — Historique des notifications */
notificationsRoutes.get('/', async (c) => {
  const userId = c.get('userId') as string;
  const limit = Math.min(parseInt(c.req.query('limit') ?? '20'), 100);
  const db = createServiceClient();
  const requestedPointVenteId = readRequestedPointVenteId(c);
  const { commerce, pointVente } = await resolveCommerceAndPointVente(db, userId, requestedPointVenteId, 'id, plan, plan_override');

  if (!commerce || !pointVente) return c.json({ data: [] });

  const { data } = await db
    .from('notifications')
    .select(NOTIFICATION_COLUMNS)
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .order('created_at', { ascending: false })
    .limit(limit);

  return c.json({ data: data ?? [] });
});

/** POST /api/notifications — Envoie une notification à tous les clients, ou à un groupe (Pro) */
notificationsRoutes.post('/', rateLimit(5, 60_000), async (c) => {
  const userId = c.get('userId') as string;
  const body = await c.req.json().catch(() => null);
  const requestedPointVenteId = readRequestedPointVenteId(c);

  const schema = z.object({
    titre: z.string().min(1).max(50),
    message: z.string().min(1).max(150),
    type: z.enum(['promo', 'info', 'urgence']).default('promo'),
    groupe: z.enum(CUSTOMER_GROUPS).optional(),
    push_icon_bg_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
  });

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.errors[0]?.message ?? 'Données invalides' }, 400);
  }

  const db = createServiceClient();
  const { commerce, pointVente } = await resolveCommerceAndPointVente(db, userId, requestedPointVenteId, 'id, plan, plan_override');

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);

  // Logo de la carte active pour l'icône Web Push.
  const { data: carteActive } = await db
    .from('cartes')
    .select('logo_url, push_icon_bg_color')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .eq('actif', true)
    .maybeSingle();
  const notifIconUrl = carteActive?.logo_url ?? undefined;

  const { groupe } = parsed.data;
  if (groupe && !getPlanLimits(getEffectivePlanRaw(commerce)).pushCiblees) {
    return c.json({ error: 'Choisir les clients est possible avec la formule Pro.' }, 403);
  }

  let audience: Audience;
  try {
    audience = await loadAudience(db, commerce.id, pointVente.id);
    if (groupe) audience = await narrowAudience(db, audience, groupe, await readGroupCartes(db, commerce.id), commerce.id, pointVente.id);
  } catch (error) {
    console.error('[notifications audience]', error);
    return c.json({ error: 'Vos clients n’ont pas pu être lus. Aucune notification n’est partie, réessayez.' }, 500);
  }
  if (groupe && audience.clientIds.size === 0) {
    return c.json({ error: 'Plus aucun client ne correspond à ce choix. Aucune notification n’est partie.' }, 409);
  }
  const webPushRecipients = webPushTargets(
    audience.web,
    (subscription) => `${PUBLIC_SITE_URL_NOTIF}/carte/${subscription.carte_id}/web?client=${subscription.client_id}`,
  );

  // Seule une nouvelle couleur oblige les iPhone à recharger l'icône avant le message.
  const iconColor = parsed.data.push_icon_bg_color;
  if (iconColor !== undefined && iconColor !== (carteActive?.push_icon_bg_color ?? null)) {
    const { error: colorError } = await db
      .from('cartes')
      .update({ push_icon_bg_color: iconColor, updated_at: new Date().toISOString() })
      .eq('commerce_id', commerce.id)
      .eq('point_vente_id', pointVente.id);
    if (colorError) {
      console.error('[notifications push icon color]', colorError);
      return c.json({ error: 'Impossible d’appliquer la couleur de notification avant l’envoi.' }, 500);
    }
    if (audience.apple.length > 0 && (await pushAppleRegistrations(audience.apple, 'notifications wallet apple icon-prefresh')).size > 0) {
      await wait(WALLET_ICON_PREFRESH_DELAY_MS);
    }
  }

  const { data: notif, error: notifInsertError } = await db
    .from('notifications')
    .insert({
      commerce_id: commerce.id,
      point_vente_id: pointVente.id,
      titre: parsed.data.titre,
      message: parsed.data.message,
      type: parsed.data.type,
      nb_destinataires: audience.clientIds.size,
      nb_delivrees: 0,
      // Enregistré avant l'envoi : l'iPhone relit la carte dès qu'il est prévenu.
      ...(groupe ? { groupe, destinataires: [...audience.clientIds] } : {}),
    })
    .select(NOTIFICATION_COLUMNS)
    .single();

  if (notifInsertError || !notif) {
    console.error('[notifications insert]', notifInsertError);
    return c.json({ error: 'Impossible d’enregistrer le message avant envoi.' }, 500);
  }

  let nbDelivreesWeb = 0;
  let successfulEndpoints: string[] = [];
  let invalidTokens: string[] = [];
  const walletDeliveredClientIds = new Set<string>();

  if (webPushRecipients.length > 0) {
    try {
      const pushResult = await sendPersonalizedPushNotifications(webPushRecipients, parsed.data.titre, parsed.data.message, notifIconUrl);
      nbDelivreesWeb = pushResult.successCount;
      successfulEndpoints = pushResult.successfulTokens;
      invalidTokens = pushResult.invalidTokens;
    } catch (err) {
      console.error('[notifications push]', err);
    }
  }

  await runLimited(audience.google, EXTERNAL_CONCURRENCY, async (client) => {
    try {
      await sendGoogleWalletMessage(client.google_pass_id, parsed.data.titre, parsed.data.message, notif.id);
      walletDeliveredClientIds.add(client.id);
    } catch (error) {
      console.error('[notifications wallet google]', error);
    }
  });
  (await pushAppleRegistrations(audience.apple, 'notifications wallet apple')).forEach((id) => walletDeliveredClientIds.add(id));

  const deliveredClientIds = new Set<string>();
  if (successfulEndpoints.length > 0) {
    const deliveredEndpointSet = new Set(successfulEndpoints);
    audience.web
      .filter((subscription) => deliveredEndpointSet.has(subscription.endpoint))
      .forEach((subscription) => deliveredClientIds.add(subscription.client_id));
  }
  walletDeliveredClientIds.forEach((id) => deliveredClientIds.add(id));

  if (invalidTokens.length > 0) {
    await disableInvalidWebPushSubscriptions(db, invalidTokens, commerce.id);
  }
  if (successfulEndpoints.length > 0) {
    await markSuccessfulWebPushSubscriptions(db, successfulEndpoints, commerce.id);
  }

  const nbDestinataires = audience.clientIds.size;
  const nbDelivrees = deliveredClientIds.size;

  const { data: updatedNotif } = await db
    .from('notifications')
    .update({
      nb_destinataires: nbDestinataires,
      nb_delivrees: nbDelivrees,
    })
    .eq('id', notif.id)
    .select(NOTIFICATION_COLUMNS)
    .single();

  return c.json({
    data: updatedNotif ?? notif,
    nb_destinataires: nbDestinataires,
    nb_delivrees: nbDelivrees,
    nb_wallet: walletDeliveredClientIds.size,
    nb_web_push: nbDelivreesWeb,
  }, 201);
});

/** POST /api/notifications/review-campaign — Envoie le lien avis Google à chaque client (lien personnalisé) */
notificationsRoutes.post('/review-campaign', async (c) => {
  const userId = c.get('userId') as string;
  const db = createServiceClient();
  const PUBLIC_SITE_URL = (process.env.PUBLIC_SITE_URL ?? 'https://www.fidelopass.com').replace(/\/$/, '');
  const requestedPointVenteId = readRequestedPointVenteId(c);

  const { commerce, pointVente } = await resolveCommerceAndPointVente(
    db,
    userId,
    requestedPointVenteId,
    'id, plan, plan_override, nom',
  );
  console.log('[review-campaign] commerce:', commerce?.id, '| plan:', commerce?.plan);

  if (!commerce || !pointVente) return c.json({ error: 'Commerce introuvable' }, 404);
  const flags = await loadCommerceFlags(db, commerce.id);

  // Vérification plan : avis Google réservé au plan Pro
  const effectivePlan = getEffectivePlanRaw(commerce);
  const planLimits = getPlanLimits(effectivePlan);
  console.log('[review-campaign] planLimits.avisGoogle:', planLimits.avisGoogle);
  if (!planLimits.avisGoogle) {
    return c.json({
      error: `La campagne avis Google est réservée au plan Pro. Plan actuel : ${effectivePlan}. Mettez à niveau votre abonnement.`,
      plan: effectivePlan,
    }, 403);
  }

  // Vérifie que la fonctionnalité est activée sur la carte
  const { data: carte, error: carteError } = await db
    .from('cartes')
    .select('id, nom, type, review_reward_enabled, review_reward_value, google_maps_url, logo_url')
    .eq('commerce_id', commerce.id)
    .eq('point_vente_id', pointVente.id)
    .eq('actif', true)
    .single();

  console.log('[review-campaign] carte:', carte?.id, '| review_reward_enabled:', carte?.review_reward_enabled, '| error:', carteError?.message);

  if (!carte) return c.json({ error: 'Carte active introuvable' }, 404);
  if (!carte.review_reward_enabled) {
    return c.json({ error: "Activez d'abord la récompense avis Google dans l'éditeur de carte (étape Options)." }, 403);
  }

  // Récupère les clients qui n'ont pas encore réclamé
  const { data: alreadyClaimed } = await db
    .from('review_rewards')
    .select('client_id')
    .eq('carte_id', carte.id);

  const claimedIds = new Set((alreadyClaimed ?? []).map((r) => r.client_id));

  const [{ data: clients }, { data: webSubscriptions }] = await Promise.all([
    db
      .from('clients')
      .select('id, nom, telephone, google_pass_id, apple_pass_serial')
      .eq('commerce_id', commerce.id)
      .eq('point_vente_id', pointVente.id),
    db
      .from('web_push_subscriptions')
      .select('client_id, endpoint, p256dh, auth')
      .eq('commerce_id', commerce.id)
      .eq('point_vente_id', pointVente.id)
      .eq('enabled', true),
  ]);

  const eligibles = (clients ?? []).filter((cl) => !claimedIds.has(cl.id));

  console.log('[review-campaign] total clients:', (clients ?? []).length, '| eligibles:', eligibles.length, '| already claimed:', claimedIds.size);

  if (eligibles.length === 0) {
    return c.json({ message: 'Tous vos clients ont déjà réclamé leur récompense.', nb_envoyes: 0, nb_eligibles: 0, nb_deja_reclame: claimedIds.size }, 200);
  }

  // Canaux disponibles
  const eligibleIds = new Set(eligibles.map((client) => client.id));
  const activeWebSubscriptions = ((webSubscriptions ?? []) as WebPushSubscriptionRow[])
    .filter((subscription) => eligibleIds.has(subscription.client_id));
  const webPushClientIds = new Set(activeWebSubscriptions.map((subscription) => subscription.client_id));
  const googleEligibles = eligibles.filter((cl) => !!cl.google_pass_id && !webPushClientIds.has(cl.id));
  const appleEligibles = eligibles.filter((cl) => !!cl.apple_pass_serial);

  console.log('[review-campaign] canaux — Web Push:', activeWebSubscriptions.length, '| Google Wallet:', googleEligibles.length, '| Apple Wallet:', appleEligibles.length);

  if (activeWebSubscriptions.length === 0 && googleEligibles.length === 0 && appleEligibles.length === 0) {
    return c.json({
      message: `${eligibles.length} client(s) éligible(s) mais aucun n'a de canal de notification actif (pas de token push, pas de Wallet).`,
      nb_envoyes: 0,
      nb_eligibles: eligibles.length,
      nb_deja_reclame: claimedIds.size,
    }, 200);
  }

  const unit = carte.type === 'tampons'
    ? (carte.review_reward_value ?? 1) === 1 ? '1 tampon offert' : `${carte.review_reward_value} tampons offerts`
    : (carte.review_reward_value ?? 1) === 1 ? '1 point offert' : `${carte.review_reward_value} points offerts`;

  const titre = `⭐ ${carte.nom} — ${unit}`;
  const message = `Laissez un avis Google sur ${carte.nom} et recevez votre récompense immédiatement.`;

  let nbEnvoyes = 0;

  // ── Étape clé pour Apple Wallet ─────────────────────────────────────
  // Apple Wallet fonctionne via un push SILENCIEUX (payload={}, apns-push-type:background).
  // Quand iOS reçoit ce push, il appelle GET /apple/v1/passes/:type/:serial pour
  // récupérer le pass mis à jour. Le pass injecte `latestNotification` (depuis la table
  // `notifications`) dans un backField "message_wallet" avec un `changeMessage`.
  // C'est ce changeMessage qui déclenche la bannière visible sur l'iPhone — PAS le payload APNs.
  //
  // Donc : on insère d'abord dans `notifications` pour que iOS récupère le bon message,
  // puis on envoie le push silencieux.
  await db.from('notifications').insert({
    commerce_id: commerce.id,
    point_vente_id: pointVente.id,
    titre,
    message,
    type: 'promo',
    nb_destinataires: eligibles.length,
    nb_delivrees: 0,
  });
  console.log('[review-campaign] notification insérée dans la table pour que Apple Wallet la détecte au fetch du pass');

  // 1. Web push natif — lien personnalisé par client
  if (activeWebSubscriptions.length > 0) {
    const webRecipients = activeWebSubscriptions.map((subscription) => ({
      endpoint: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      clickUrl: `${PUBLIC_SITE_URL}/review/${carte.id}?client_id=${subscription.client_id}`,
    }));
    const reviewIconUrl = (carte as { logo_url?: string | null }).logo_url ?? undefined;
    const pushResult = await sendPersonalizedPushNotifications(webRecipients, titre, message, reviewIconUrl).catch((err) => {
      console.error('[review-campaign web-push]', err);
      return { successCount: 0, successfulTokens: [] as string[], invalidTokens: [] as string[] };
    });
    console.log('[review-campaign] Web Push envoyés:', pushResult.successCount, '/', activeWebSubscriptions.length);
    nbEnvoyes += pushResult.successCount;
    if (pushResult.invalidTokens.length > 0) {
      await disableInvalidWebPushSubscriptions(db, pushResult.invalidTokens, commerce.id);
    }
  }

  // 2. Google Wallet — message avec lien cliquable
  for (const cl of googleEligibles) {
    const reviewUrl = `${PUBLIC_SITE_URL}/review/${carte.id}?client_id=${cl.id}`;
    await sendGoogleWalletMessage(
      cl.google_pass_id as string,
      titre,
      `${message}\n👉 ${reviewUrl}`,
    ).then(() => { nbEnvoyes++; }).catch((err) => console.error('[review-campaign google wallet]', err));
  }
  console.log('[review-campaign] Google Wallet traités:', googleEligibles.length);

  // 3. Apple Wallet — push SILENCIEUX (payload={}, apns-push-type:background, priority:5)
  //    iOS reçoit le push → appelle GET /apple/v1/passes/:type/:serial
  //    → le pass est régénéré avec latestNotification (inséré ci-dessus)
  //    → backField "message_wallet" change → iOS affiche le changeMessage en bannière visible
  if (appleEligibles.length > 0) {
    const appleIds = appleEligibles.map((cl) => cl.id);
    const { data: registrations } = await db
      .from('apple_pass_registrations')
      .select('client_id, push_token, pass_type_identifier')
      .in('client_id', appleIds);

    console.log('[review-campaign] Apple registrations trouvées:', (registrations ?? []).length, '/', appleEligibles.length);

    const passTypeId = process.env.APPLE_PASS_TYPE_ID ?? '';
    const uniqueRegistrations = Array.from(
      new Map((registrations ?? []).map((registration) => [registration.push_token, registration])).values(),
    );
    await Promise.allSettled(
      uniqueRegistrations.map((r) => pushApplePassUpdate(
        r.push_token,
        passTypeId || r.pass_type_identifier,
      ).then(() => { nbEnvoyes++; })
        .catch((err) => console.error('[review-campaign apple wallet]', err))),
    );
  }

  console.log('[review-campaign] TOTAL envoyés:', nbEnvoyes, '/ eligibles:', eligibles.length);

  // 4. SMS (si toggle activé et crédits disponibles)
  let nbSmsEnvoyes = 0;
  if (Boolean(flags?.sms_review_enabled) && Number(flags?.sms_credits ?? 0) > 0) {
    const lienAvis = (carte as { google_maps_url?: string | null }).google_maps_url ?? '';
    const smsEligibles = eligibles.filter((cl) => !!(cl as { telephone?: string | null }).telephone);
    console.log('[review-campaign] SMS éligibles:', smsEligibles.length);

    for (const cl of smsEligibles) {
      const telephone = (cl as { telephone: string }).telephone;
      const msg = personnaliserMessage(
        'Bonjour {prenom} ! Laissez un avis Google sur {commerce} et recevez votre récompense : {lien_avis}',
        {
          prenom: (cl as { nom?: string | null }).nom ?? '',
          commerce: (commerce.nom as string | null) ?? '',
          lien_avis: lienAvis,
          lien_carte: `${PUBLIC_SITE_URL_NOTIF}/carte/${carte.id}`,
        },
      );
      const result = await sendSMS(telephone, msg, commerce.id, cl.id, 'review');
      if (result.success) nbSmsEnvoyes++;
    }
    console.log('[review-campaign] SMS envoyés:', nbSmsEnvoyes);
  }

  return c.json({
    nb_eligibles: eligibles.length,
    nb_envoyes: nbEnvoyes,
    nb_deja_reclame: claimedIds.size,
    nb_sms: nbSmsEnvoyes,
    detail: {
      web_push: activeWebSubscriptions.length,
      google_wallet: googleEligibles.length,
      apple_wallet: appleEligibles.length,
      sms: nbSmsEnvoyes,
    },
  }, 201);
});
