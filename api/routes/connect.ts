import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { z } from 'zod';
import type { ApiEnv } from '../types';
import { createServiceClient } from '../../src/lib/supabase';
import { authMiddleware } from '../middleware/auth';
import { paidMiddleware } from '../middleware/paid';
import { applyProgressIncrement, applyRewardRedemption, getProgramType } from '../services/loyalty-progress';
import { readRequestedPointVenteId, resolveCommerceAndPointVente } from '../utils/point-vente';
import { getPublicSiteUrl } from '../utils/public-site-url';
import {
  extractScanCode,
  findClientByCode,
  getProgress,
  loadActiveCommerce,
  scannerScopeError,
  updateWalletsAfterScannerTransaction,
  type ScanClient,
} from './scanners';

/** Fidelopass Connect : application de caisse qui lit la scannette en arrière-plan. */
export const connectRoutes = new Hono<ApiEnv>();

const TOKEN_HEADER = 'x-connect-token';
const PAIRING_TTL_SECONDS = 10 * 60;
// Sans 0/O, 1/I/L : le commerçant recopie ce code à la main.
const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PAIRING_LENGTH = 8;

type Db = ReturnType<typeof createServiceClient>;
type Terminal = { id: string; commerce_id: string; point_vente_id: string; nom: string; revoked_at: string | null };
type ApplyResult = {
  status: 'ok' | 'duplicate' | 'conflict' | 'revoked' | 'client_not_allowed' | 'request_reused' | 'no_reward';
  tampons_actuels?: number;
  recompenses_obtenues?: number;
  rewards_earned?: number;
  replayed?: boolean;
};

const claimSchema = z.object({
  code: z.string().max(40),
  nom: z.string().trim().min(1).max(80),
  platform: z.string().max(40).default(''),
  version: z.string().max(40).default(''),
});
const pairingSchema = z.object({ point_vente_id: z.string().uuid().optional() });
const openSchema = z.object({
  port: z.coerce.number().int().min(1024).max(65535),
  state: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/),
});
const scanSchema = z.object({
  request_id: z.string().uuid(),
  code: z.string().min(1).max(2048),
  mode: z.enum(['stamp', 'redeem', 'inspect']),
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (c: Context, status: 400 | 401 | 403 | 404 | 409 | 429, code: string, error: string) =>
  c.json({ success: false, code, error }, status);

/** JSON illisible : null. Les autres erreurs (corps trop long) remontent. */
const readJson = (c: Context): Promise<unknown> => c.req.json().catch((error: unknown) => {
  if (error instanceof SyntaxError) return null;
  throw error;
});

connectRoutes.use('*', bodyLimit({
  maxSize: 16_384,
  onError: (c) => c.json({ success: false, code: 'BODY_TOO_LARGE', error: 'Demande trop longue.' }, 413),
}));

// ── Espace commerçant ────────────────────────────────────────────────────────

async function loadMerchant(c: Context<ApiEnv>) {
  const db = createServiceClient();
  const { commerce, pointVente, pointsVente, access } = await resolveCommerceAndPointVente(
    db, c.get('userId') as string, readRequestedPointVenteId(c), 'id, nom, plan',
  );
  return commerce && pointVente && access ? { db, commerce, pointVente, pointsVente, access } : null;
}

const NOT_FOUND = 'Commerce introuvable';
const MANAGERS_ONLY = 'Seuls le propriétaire et les administrateurs peuvent gérer les caisses.';

connectRoutes.get('/terminals', authMiddleware, paidMiddleware, async (c) => {
  const merchant = await loadMerchant(c);
  if (!merchant) return c.json({ error: NOT_FOUND }, 404);
  const { data, error } = await merchant.db
    .from('connect_terminals')
    .select('id, nom, platform, app_version, point_vente_id, last_seen_at, created_at')
    .eq('commerce_id', merchant.commerce.id)
    .is('revoked_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const names = new Map(merchant.pointsVente.map((point) => [point.id, point.nom]));
  return c.json({
    data: {
      can_manage: merchant.access.role !== 'staff',
      point_vente_nom: merchant.pointVente.nom,
      points_vente: merchant.pointsVente.map(({ id, nom }) => ({ id, nom })),
      terminals: (data ?? []).map((terminal) => ({ ...terminal, point_vente_nom: names.get(terminal.point_vente_id) ?? null })),
    },
  });
});

connectRoutes.post('/pairing-codes', authMiddleware, paidMiddleware, async (c) => {
  const merchant = await loadMerchant(c);
  if (!merchant) return c.json({ error: NOT_FOUND }, 404);
  if (merchant.access.role === 'staff') return c.json({ error: MANAGERS_ONLY }, 403);

  // Un point de vente demandé explicitement n'est jamais remplacé par un autre.
  const parsed = pairingSchema.safeParse((await readJson(c)) ?? {});
  const requested = parsed.success ? parsed.data.point_vente_id : undefined;
  const pointVente = requested ? merchant.pointsVente.find((point) => point.id === requested) : merchant.pointVente;
  if (!parsed.success || !pointVente) return c.json({ error: 'Point de vente introuvable' }, 404);

  const code = Array.from({ length: PAIRING_LENGTH }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join('');
  const { error } = await merchant.db.from('connect_pairing_codes').insert({
    commerce_id: merchant.commerce.id,
    point_vente_id: pointVente.id,
    code_hash: sha256(code),
    created_by: c.get('userId'),
    expires_at: new Date(Date.now() + PAIRING_TTL_SECONDS * 1000).toISOString(),
  });
  if (error) throw error;
  return c.json({ data: { code: `${code.slice(0, 4)}-${code.slice(4)}`, expires_in: PAIRING_TTL_SECONDS } }, 201);
});

connectRoutes.delete('/terminals/:id', authMiddleware, paidMiddleware, async (c) => {
  const merchant = await loadMerchant(c);
  if (!merchant) return c.json({ error: NOT_FOUND }, 404);
  if (merchant.access.role === 'staff') return c.json({ error: MANAGERS_ONLY }, 403);
  const id = z.string().uuid().safeParse(c.req.param('id'));
  if (!id.success) return c.json({ error: 'Caisse introuvable' }, 404);
  const { data, error } = await merchant.db
    .from('connect_terminals')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id.data)
    .eq('commerce_id', merchant.commerce.id)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return data ? c.json({ data: { revoked: true } }) : c.json({ error: 'Caisse introuvable' }, 404);
});

// ── Application Connect ──────────────────────────────────────────────────────

/**
 * GET /api/connect/open — « Se connecter » : l'application ouvre cette adresse dans le navigateur.
 * Le commerçant autorise l'ordinateur sur le site, qui renvoie un code à usage unique vers
 * l'application, uniquement sur ce même ordinateur (127.0.0.1).
 */
connectRoutes.get('/open', (c) => {
  const target = new URL('/dashboard/connect', getPublicSiteUrl());
  const outcome = c.req.query('associe');
  const request = openSchema.safeParse(c.req.query());
  if (outcome === '1' || outcome === '0') target.searchParams.set('associe', outcome);
  else if (request.success) {
    target.searchParams.set('port', String(request.data.port));
    target.searchParams.set('state', request.data.state);
  }
  return c.redirect(target.toString(), 302);
});

// Frein aux essais de codes. La vraie protection reste le code : 31^8 combinaisons, 10 minutes, un seul usage.
const claimAttempts = new Map<string, { count: number; resetAt: number }>();
function tooManyClaims(c: Context) {
  const now = Date.now();
  if (claimAttempts.size > 5000) claimAttempts.clear();
  const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const entry = claimAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    claimAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  entry.count += 1;
  return entry.count > 10;
}

/** POST /api/connect/claim — échange un code d'association contre le jeton de cette caisse */
connectRoutes.post('/claim', async (c) => {
  if (tooManyClaims(c)) return fail(c, 429, 'TOO_MANY_ATTEMPTS', 'Trop d’essais. Patientez une minute.');
  const parsed = claimSchema.safeParse(await readJson(c));
  const code = parsed.success ? parsed.data.code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  if (!parsed.success || code.length !== PAIRING_LENGTH) {
    return fail(c, 400, 'INVALID_CODE', 'Vérifiez le code affiché dans votre espace Fidelopass.');
  }

  const db = createServiceClient();
  const token = randomBytes(32).toString('base64url');
  const { data: terminalId, error } = await db.rpc('connect_claim', {
    p_code_hash: sha256(code),
    p_token_hash: sha256(token),
    p_nom: parsed.data.nom,
    p_platform: parsed.data.platform,
    p_app_version: parsed.data.version,
  });
  if (error) throw error;
  if (!terminalId) return fail(c, 401, 'INVALID_CODE', 'Code expiré ou déjà utilisé. Créez-en un nouveau.');
  return c.json({ success: true, data: { token } }, 201);
});

async function loadTerminal(c: Context) {
  const token = c.req.header(TOKEN_HEADER)?.trim() ?? '';
  const db = createServiceClient();
  const { data, error } = token
    ? await db
      .from('connect_terminals')
      .select('id, commerce_id, point_vente_id, nom, revoked_at')
      .eq('token_hash', sha256(token))
      .maybeSingle()
    : { data: null, error: null };
  if (error) throw error;
  const terminal = data as Terminal | null;
  if (!terminal || terminal.revoked_at) {
    return fail(c, 401, 'TERMINAL_NOT_LINKED', 'Cette caisse n’est plus associée à Fidelopass.');
  }

  const active = await loadActiveCommerce(c, db, terminal);
  if (active instanceof Response) return active;
  await db.from('connect_terminals').update({ last_seen_at: new Date().toISOString() }).eq('id', terminal.id);
  return { db, terminal, ...active };
}

/** GET /api/connect/me — état de la caisse associée */
connectRoutes.get('/me', async (c) => {
  const context = await loadTerminal(c);
  if (context instanceof Response) return context;
  return c.json({
    success: true,
    data: {
      terminal_nom: context.terminal.nom,
      commerce_nom: context.commerce.nom ?? 'Commerce',
      point_vente_nom: context.pointVente.nom ?? 'Point de vente',
    },
  });
});

function describe(client: ScanClient) {
  const progress = getProgress(client);
  return {
    nom: client.nom?.trim() || 'Client',
    type: getProgramType(client.cartes),
    solde: progress.current,
    objectif: progress.goal,
    recompenses: client.recompenses_obtenues ?? 0,
    recompense: client.cartes.recompense_description || 'Récompense',
  };
}

function walletMessage(client: ScanClient, mode: 'stamp' | 'redeem', rewardsEarned: number) {
  if (mode === 'redeem') return { titre: '✅ Récompense utilisée', body: 'Merci de votre fidélité !' };
  if (rewardsEarned > 0) return { titre: '🎁 Récompense débloquée !', body: 'Présentez votre carte pour en profiter.' };
  const { current, goal } = getProgress(client);
  return { titre: '🎉 Nouveau tampon !', body: `Plus que ${Math.max(0, goal - current)} avant votre récompense.` };
}

async function applyScan(db: Db, terminalId: string, requestId: string, client: ScanClient, mode: 'stamp' | 'redeem') {
  const next = mode === 'stamp'
    ? applyProgressIncrement(client.cartes, client, 1)
    : applyRewardRedemption(client.cartes, client, 1);
  const { data, error } = await db.rpc('connect_apply', {
    p_terminal_id: terminalId,
    p_request_id: requestId,
    p_client_id: client.id,
    p_kind: mode === 'stamp' ? 'stamp' : 'reward',
    p_expected_tampons: client.tampons_actuels ?? 0,
    p_expected_rewards: client.recompenses_obtenues ?? 0,
    p_new_tampons: next.newTampons,
    p_new_rewards: next.recompensesObtenues,
    p_score_before: next.activeScoreBefore,
    p_score_after: next.activeScoreAfter,
  });
  if (error) throw error;
  return data as ApplyResult;
}

/**
 * POST /api/connect/scan — traite un scan de carte.
 * `request_id` identifie le scan : le renvoyer après une coupure ne crédite jamais deux fois.
 */
connectRoutes.post('/scan', async (c) => {
  const context = await loadTerminal(c);
  if (context instanceof Response) return context;
  const { db, terminal } = context;

  const parsed = scanSchema.safeParse(await readJson(c));
  const code = parsed.success ? extractScanCode(parsed.data.code, true) : '';
  if (!parsed.success || !code) return fail(c, 400, 'INVALID_SCAN', 'Scan illisible. Réessayez.');
  const { mode, request_id: requestId } = parsed.data;

  // Un autre appareil peut modifier la carte entre la lecture et l'écriture : on relit puis on recalcule.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const found = await findClientByCode(db, code);
    const scopeError = scannerScopeError(c, found, terminal);
    if (scopeError) return scopeError;
    const client = found as ScanClient;
    if (mode === 'inspect') return c.json({ success: true, data: { status: 'card', client: describe(client) } });
    if (getProgramType(client.cartes) !== 'tampons') {
      return fail(c, 409, 'POINTS_PROGRAM', 'Carte à points : ajoutez le montant depuis Fidelopass.');
    }

    const result = await applyScan(db, terminal.id, requestId, client, mode);
    switch (result.status) {
      case 'conflict':
        continue;
      case 'duplicate':
        return c.json({ success: true, data: { status: 'duplicate', client: describe(client) } });
      case 'no_reward':
        return fail(c, 409, 'NO_REWARD_AVAILABLE', 'Aucune récompense disponible sur cette carte.');
      case 'ok':
        break;
      default:
        return fail(c, 403, result.status.toUpperCase(), 'Ce scan n’est pas autorisé sur cette caisse.');
    }

    const updated: ScanClient = {
      ...client,
      tampons_actuels: result.tampons_actuels ?? 0,
      recompenses_obtenues: result.recompenses_obtenues ?? 0,
    };
    const rewardsEarned = result.rewards_earned ?? 0;
    // La caisse n'attend pas Apple et Google : le passage est déjà enregistré.
    if (!result.replayed) {
      void updateWalletsAfterScannerTransaction(db, client, updated, walletMessage(updated, mode, rewardsEarned))
        .catch((error) => console.error('[connect wallet]', error));
    }
    return c.json({
      success: true,
      data: {
        status: mode === 'stamp' ? 'stamped' : 'redeemed',
        reward_earned: rewardsEarned > 0,
        client: describe(updated),
      },
    });
  }
  return fail(c, 409, 'CLIENT_BUSY', 'Carte modifiée au même moment. Scannez à nouveau.');
});
