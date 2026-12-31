import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { timingSafeEqual } from 'node:crypto';
import { clientIp, rateLimit } from '../middleware/rate-limit';
import {
  createTrial, getTrial, hasContact, isAdded, registerDevice, stampTrial, trialApplePass, trialGoogleUrl, trialsOnDevice, type TrialCard,
} from '../services/trial-card';
import type { ApiEnv } from '../types';

/** Essai de la carte sur son téléphone, sans compte. L'identifiant de l'essai, impossible à deviner, sert de clé. */
export const trialCardRoutes = new Hono<ApiEnv>();

const EXPIRED = { error: 'Cet essai est terminé. Revenez à votre carte pour en lancer un nouveau.' };
const image = (data: Buffer, type: string) => new Response(new Uint8Array(data), {
  headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
});

/** Ce qui change pendant l'essai ; la carte et ses images ne sont envoyées qu'à l'ouverture. */
function progress(trial: TrialCard) {
  return {
    tampons: trial.tampons,
    recompenses: trial.recompenses,
    ajoutee: isAdded(trial),
    android: trial.google.ajoutee,
  };
}

trialCardRoutes.post('/', rateLimit(20, 10 * 60_000), bodyLimit({
  maxSize: 3 * 1024 * 1024,
  onError: (c) => c.json({ error: 'Vos images sont trop lourdes.' }, 413),
}), async (c) => {
  const body = await c.req.json().catch(() => null);
  if (hasContact(`${body?.carte?.nom ?? ''}\n${body?.carte?.recompense ?? ''}`)) {
    return c.json({ error: 'Pour l’essai, retirez les adresses internet et les numéros de téléphone du nom et du cadeau.' }, 400);
  }
  const trial = await createTrial(body?.carte, body?.logo, body?.logo_perso === true, clientIp(c));
  if (!trial) return c.json({ error: 'Votre carte est incomplète ou une image ne peut pas être lue.' }, 400);
  return c.json({ id: trial.id }, 201);
});

// ── Mises à jour demandées par l'iPhone (service web Apple Wallet) ──────────

function passTrial(c: Context): TrialCard | null {
  const trial = getTrial(c.req.param('serial') ?? '');
  const given = Buffer.from(c.req.header('Authorization') ?? '');
  const expected = Buffer.from(`ApplePass ${trial?.token}`);
  return trial && given.length === expected.length && timingSafeEqual(given, expected) ? trial : null;
}

trialCardRoutes.post('/apple/v1/devices/:device/registrations/:passType/:serial', bodyLimit({ maxSize: 4096 }), async (c) => {
  const trial = passTrial(c);
  if (!trial) return c.body(null, 401);
  const body = await c.req.json().catch(() => null);
  const known = trial.appareils.has(c.req.param('device'));
  if (!registerDevice(trial, c.req.param('device'), String(body?.pushToken ?? ''), c.req.param('passType'))) return c.body(null, 400);
  return c.body(null, known ? 200 : 201);
});

trialCardRoutes.delete('/apple/v1/devices/:device/registrations/:passType/:serial', (c) => {
  const trial = passTrial(c);
  if (!trial) return c.body(null, 401);
  trial.appareils.delete(c.req.param('device'));
  return c.body(null, 200);
});

trialCardRoutes.get('/apple/v1/devices/:device/registrations/:passType', (c) => {
  const since = Number(c.req.query('passesUpdatedSince')) || 0;
  const changed = trialsOnDevice(c.req.param('device')).filter((trial) => trial.modifiee > since);
  if (!changed.length) return c.body(null, 204);
  return c.json({
    serialNumbers: changed.map((trial) => trial.id),
    lastUpdated: String(Math.max(...changed.map((trial) => trial.modifiee))),
  });
});

trialCardRoutes.get('/apple/v1/passes/:passType/:serial', rateLimit(20, 60_000), async (c) => {
  const trial = passTrial(c);
  if (!trial) return c.body(null, 401);
  const since = Date.parse(c.req.header('If-Modified-Since') ?? '');
  if (Math.floor(trial.modifiee / 1000) * 1000 <= since) return c.body(null, 304);
  return applePass(c, trial);
});

trialCardRoutes.post('/apple/v1/log', (c) => c.body(null, 200));

async function applePass(c: Context, trial: TrialCard) {
  try {
    const modified = new Date(trial.modifiee).toUTCString();
    return new Response(new Uint8Array(await trialApplePass(trial)), {
      headers: {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'inline; filename="carte-essai.pkpass"',
        'Cache-Control': 'no-store',
        'Last-Modified': modified,
      },
    });
  } catch (error) {
    console.error('[essai] carte Apple', error);
    return c.json({ error: 'La carte n’a pas pu être préparée. Réessayez dans quelques instants.' }, 500);
  }
}

// ── Page d'essai ────────────────────────────────────────────────────────────

trialCardRoutes.get('/:id', rateLimit(90, 60_000), (c) => {
  const trial = getTrial(c.req.param('id') ?? '');
  c.header('Cache-Control', 'no-store');
  if (!trial) return c.json(EXPIRED, 404);
  return c.json(c.req.query('suivi') ? progress(trial) : { ...progress(trial), carte: trial.carte });
});

trialCardRoutes.get('/:id/logo.png', (c) => {
  const trial = getTrial(c.req.param('id') ?? '');
  return trial ? image(trial.logo, 'image/png') : c.notFound();
});

trialCardRoutes.get('/:id/banniere.jpg', (c) => {
  const trial = getTrial(c.req.param('id') ?? '');
  return trial?.photo ? image(trial.photo, 'image/jpeg') : c.notFound();
});

trialCardRoutes.get('/:id/apple', rateLimit(15, 60_000), (c) => {
  const trial = getTrial(c.req.param('id') ?? '');
  return trial ? applePass(c, trial) : c.json(EXPIRED, 404);
});

trialCardRoutes.post('/:id/google', rateLimit(15, 60_000), (c) => {
  const trial = getTrial(c.req.param('id') ?? '');
  if (!trial) return c.json(EXPIRED, 404);
  try {
    return c.json({ url: trialGoogleUrl(trial) });
  } catch (error) {
    console.error('[essai] carte Google', error);
    return c.json({ error: 'La carte n’a pas pu être préparée. Réessayez dans quelques instants.' }, 500);
  }
});

trialCardRoutes.post('/:id/tampon', rateLimit(15, 60_000), async (c) => {
  const trial = getTrial(c.req.param('id') ?? '');
  if (!trial) return c.json(EXPIRED, 404);
  const result = await stampTrial(trial);
  if (!result) return c.json({ error: 'Vous avez bien essayé cette carte ! Gardez-la pour continuer.' }, 409);
  return c.json({ ...progress(trial), ...result });
});
