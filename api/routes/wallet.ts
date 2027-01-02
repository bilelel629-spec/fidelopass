import { Hono, type Context } from 'hono';
import type { ApiEnv } from '../types';
import { z } from 'zod';
import { createServiceClient } from '../../src/lib/supabase';
import { generateApplePass } from '../services/apple-wallet';
import { generateGooglePass } from '../services/google-wallet';
import { latestMessageFor, sentToEveryoneOr } from '../services/wallet-message';
import { rewardCountMoved } from '../services/wallet-change-message';
import { withEffectiveCommerceLogo } from '../utils/commerce-logo';

export const walletRoutes = new Hono<ApiEnv>();

const RECENT_WALLET_MESSAGE_WINDOW_DAYS = 7;

const bodySchema = z.object({
  client_id: z.string().uuid(),
});

async function parseClientId(c: Context) {
  if (c.req.method === 'GET') {
    return bodySchema.safeParse({ client_id: c.req.query('client_id') });
  }

  const body = await c.req.json().catch(() => ({}));
  return bodySchema.safeParse(body);
}

async function loadWalletContext(
  carteId: string,
  clientId: string,
  commerceSelect: string,
) {
  const db = createServiceClient();

  const { data: carte } = await db
    .from('cartes')
    .select(`*, commerces(${commerceSelect}), points_vente(id, nom, adresse, latitude, longitude, rayon_geo)`)
    .eq('id', carteId)
    .eq('actif', true)
    .single();

  if (!carte) {
    return { db, carte: null, client: null, latestNotification: null } as const;
  }

  const { data: client } = await db
    .from('clients')
    .select('*')
    .eq('id', clientId)
    .single();

  const carteData = carte as any;
  const { data: recentMessages } = await db
    .from('notifications')
    .select('titre, message, type, created_at')
    .or(sentToEveryoneOr(clientId))
    .eq('commerce_id', carteData.commerce_id)
    .eq('point_vente_id', (carteData as { point_vente_id?: string | null }).point_vente_id ?? '')
    .gte('created_at', new Date(Date.now() - RECENT_WALLET_MESSAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString())
    .order('created_at', { ascending: false })
    .limit(200);

  return { db, carte: withEffectiveCommerceLogo(carteData), client, latestNotification: latestMessageFor(recentMessages, client) } as const;
}

async function isValidApplePassAuth(c: Context, serialNumber: string): Promise<boolean> {
  const auth = c.req.header('Authorization') ?? '';
  if (!auth.startsWith('ApplePass ')) return false;
  const db = createServiceClient();
  const { data: client } = await db
    .from('clients')
    .select('id, apple_auth_token')
    .eq('id', serialNumber)
    .maybeSingle();
  if (!client) return false;
  const appleAuthToken = (client as { apple_auth_token?: string | null }).apple_auth_token;
  const acceptedTokens = new Set([client.id]);
  if (appleAuthToken) acceptedTokens.add(appleAuthToken);
  return acceptedTokens.has(auth.replace('ApplePass ', ''));
}

function latestValidDate(...values: Array<string | null | undefined>): Date {
  const timestamps = values
    .map((value) => value ? new Date(value).getTime() : NaN)
    .filter((value) => Number.isFinite(value));

  if (timestamps.length === 0) return new Date();
  return new Date(Math.max(...timestamps));
}

async function loadApplePassByClient(serialNumber: string) {
  const db = createServiceClient();
  const { data: client } = await db
    .from('clients')
    .select('*, cartes(*, commerces(id, nom, logo_url, latitude, longitude, rayon_geo, plan), points_vente(id, nom, adresse, latitude, longitude, rayon_geo))')
    .eq('id', serialNumber)
    .single();

  if (!client?.cartes) return { db, client: null, carte: null, latestNotification: null } as const;
  const { cartes, ...clientData } = client as typeof client & { cartes: unknown };
  const { data: recentMessages } = await db
    .from('notifications')
    .select('titre, message, type, created_at')
    .or(sentToEveryoneOr(serialNumber))
    .eq('commerce_id', clientData.commerce_id)
    .eq('point_vente_id', (clientData as { point_vente_id?: string | null }).point_vente_id ?? '')
    .gte('created_at', new Date(Date.now() - RECENT_WALLET_MESSAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString())
    .order('created_at', { ascending: false })
    .limit(200);
  return { db, client: clientData, carte: withEffectiveCommerceLogo(cartes), latestNotification: latestMessageFor(recentMessages, clientData) } as const;
}

walletRoutes.post('/apple/v1/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier/:serialNumber', async (c) => {
  const serialNumber = c.req.param('serialNumber') ?? '';
  if (!await isValidApplePassAuth(c, serialNumber)) return c.body(null, 401);
  const deviceLibraryIdentifier = c.req.param('deviceLibraryIdentifier') ?? '';
  const passTypeIdentifier = c.req.param('passTypeIdentifier') ?? '';
  const body = await c.req.json().catch(() => ({}));
  const pushToken = typeof body.pushToken === 'string' ? body.pushToken : '';
  if (!pushToken) return c.json({ error: 'pushToken manquant' }, 400);

  const db = createServiceClient();
  const { error } = await db
    .from('apple_pass_registrations')
    .upsert({
      client_id: serialNumber,
      device_library_identifier: deviceLibraryIdentifier,
      pass_type_identifier: passTypeIdentifier,
      push_token: pushToken,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'client_id,device_library_identifier,pass_type_identifier' });

  if (error) {
    console.error('[Apple Wallet register]', error);
    return c.json({ error: 'Registration impossible' }, 500);
  }

  return c.body(null, 201);
});

walletRoutes.delete('/apple/v1/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier/:serialNumber', async (c) => {
  const serialNumber = c.req.param('serialNumber') ?? '';
  if (!await isValidApplePassAuth(c, serialNumber)) return c.body(null, 401);
  const deviceLibraryIdentifier = c.req.param('deviceLibraryIdentifier') ?? '';
  const passTypeIdentifier = c.req.param('passTypeIdentifier') ?? '';

  await createServiceClient()
    .from('apple_pass_registrations')
    .delete()
    .eq('client_id', serialNumber)
    .eq('device_library_identifier', deviceLibraryIdentifier)
    .eq('pass_type_identifier', passTypeIdentifier);

  return c.body(null, 200);
});

walletRoutes.get('/apple/v1/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier', async (c) => {
  const deviceLibraryIdentifier = c.req.param('deviceLibraryIdentifier') ?? '';
  const passTypeIdentifier = c.req.param('passTypeIdentifier') ?? '';
  // Tag envoyé par iOS : il ne veut que les passes modifiés depuis cette date.
  const passesUpdatedSinceRaw = c.req.query('passesUpdatedSince');
  const sinceDate = passesUpdatedSinceRaw ? new Date(passesUpdatedSinceRaw) : null;
  const sinceMs = sinceDate && !Number.isNaN(sinceDate.getTime()) ? sinceDate.getTime() : null;

  const db = createServiceClient();
  const { data, error } = await db
    .from('apple_pass_registrations')
    .select('client_id')
    .eq('device_library_identifier', deviceLibraryIdentifier)
    .eq('pass_type_identifier', passTypeIdentifier);

  if (error) {
    console.error('[Apple Wallet list registrations]', error);
    return c.json({ error: 'Impossible de lister les passes' }, 500);
  }

  const clientIds = Array.from(new Set((data ?? []).map((row) => row.client_id).filter(Boolean)));
  if (clientIds.length === 0) {
    return c.json({ serialNumbers: [], lastUpdated: new Date().toISOString() });
  }

  // Date de dernière modif de chaque pass = max(client.updated_at, carte.updated_at,
  // dernière notification du point de vente). Permet de ne renvoyer QUE les passes
  // réellement modifiés depuis le tag → iOS ne re-télécharge pas toutes les cartes.
  const { data: clients } = await db
    .from('clients')
    .select('id, updated_at, carte_id, point_vente_id')
    .in('id', clientIds);
  const rows = clients ?? [];

  const carteIds = Array.from(new Set(rows.map((r) => r.carte_id).filter(Boolean)));
  const pointIds = Array.from(new Set(rows.map((r) => r.point_vente_id).filter(Boolean)));

  const [cartesRes, notifsRes] = await Promise.all([
    carteIds.length
      ? db.from('cartes').select('id, updated_at').in('id', carteIds)
      : Promise.resolve({ data: [] as Array<{ id: string; updated_at: string | null }> }),
    pointIds.length
      ? db.from('notifications').select('point_vente_id, created_at').in('point_vente_id', pointIds).order('created_at', { ascending: false })
      : Promise.resolve({ data: [] as Array<{ point_vente_id: string; created_at: string | null }> }),
  ]);

  const carteUpdatedAt = new Map<string, string | null>();
  for (const carte of (cartesRes.data ?? [])) carteUpdatedAt.set(carte.id, carte.updated_at);
  const pointLastNotif = new Map<string, string | null>();
  for (const notif of (notifsRes.data ?? [])) {
    if (!pointLastNotif.has(notif.point_vente_id)) pointLastNotif.set(notif.point_vente_id, notif.created_at);
  }

  let maxLastMod = 0;
  const serialNumbers = rows
    .filter((row) => {
      const lastMod = latestValidDate(
        row.updated_at,
        row.carte_id ? carteUpdatedAt.get(row.carte_id) : null,
        row.point_vente_id ? pointLastNotif.get(row.point_vente_id) : null,
      ).getTime();
      if (lastMod > maxLastMod) maxLastMod = lastMod;
      return sinceMs === null || lastMod > sinceMs;
    })
    .map((row) => row.id);

  return c.json({
    serialNumbers,
    lastUpdated: new Date(maxLastMod || Date.now()).toISOString(),
  });
});

walletRoutes.get('/apple/v1/passes/:passTypeIdentifier/:serialNumber', async (c) => {
  const serialNumber = c.req.param('serialNumber') ?? '';
  if (!await isValidApplePassAuth(c, serialNumber)) return c.body(null, 401);

  const { carte, client, latestNotification } = await loadApplePassByClient(serialNumber);
  if (!carte || !client) return c.json({ error: 'Pass introuvable' }, 404);

  const lastModifiedDate = latestValidDate(
    (client as { updated_at?: string | null }).updated_at,
    (carte as { updated_at?: string | null }).updated_at,
    (latestNotification as { created_at?: string | null } | null)?.created_at,
  );

  const ifModifiedSince = c.req.header('If-Modified-Since');
  if (ifModifiedSince) {
    const sinceDate = new Date(ifModifiedSince);
    if (!isNaN(sinceDate.getTime()) && lastModifiedDate <= sinceDate) {
      return c.body(null, 304);
    }
  }

  // L'iPhone compare l'ancienne et la nouvelle carte sans savoir pourquoi le solde a changé.
  const { data: lastMovement } = await createServiceClient()
    .from('transactions')
    .select('type, valeur, points_avant, points_apres, created_at')
    .eq('client_id', serialNumber)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  try {
    const passBuffer = await generateApplePass(
      carte as Parameters<typeof generateApplePass>[0],
      client as Parameters<typeof generateApplePass>[1],
      latestNotification ?? null,
      /^(retrait_|reset$)/.test(lastMovement?.type ?? ''),
      null,
      rewardCountMoved(lastMovement, ifModifiedSince),
    );

    return new Response(new Uint8Array(passBuffer), {
      headers: {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'inline; filename="fidelite.pkpass"',
        'Cache-Control': 'no-store',
        'Last-Modified': lastModifiedDate.toUTCString(),
      },
    });
  } catch (err) {
    console.error('[Apple Wallet update pass]', err);
    return c.json({ error: 'Erreur lors de la génération du pass' }, 500);
  }
});

/** POST /api/wallet/apple/:carteId — Génère un .pkpass Apple Wallet */
const appleWalletHandler = async (c: Context) => {
  const carteId = c.req.param('carteId') ?? '';
  const parsed = await parseClientId(c);

  if (!parsed.success) {
    return c.json({ error: 'client_id manquant ou invalide' }, 400);
  }

  const { db, carte, client, latestNotification } = await loadWalletContext(
    carteId,
    parsed.data.client_id,
    'id, nom, logo_url, latitude, longitude, rayon_geo, plan',
  );

  if (!carte) return c.json({ error: 'Carte introuvable' }, 404);

  if (!client) return c.json({ error: 'Client introuvable' }, 404);

  try {
    const passBuffer = await generateApplePass(
      carte as Parameters<typeof generateApplePass>[0],
      client,
      latestNotification ?? null,
    );

    await db.from('clients').update({ apple_pass_serial: client.id }).eq('id', client.id);

    return new Response(new Uint8Array(passBuffer), {
      headers: {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'inline; filename="fidelite.pkpass"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[Apple Wallet]', err);
    return c.json({ error: 'Erreur lors de la génération du pass' }, 500);
  }
};

walletRoutes.get('/apple/:carteId', appleWalletHandler);
walletRoutes.post('/apple/:carteId', appleWalletHandler);

/** POST /api/wallet/google/:carteId — Génère l'URL d'ajout Google Wallet */
walletRoutes.post('/google/:carteId', async (c) => {
  const carteId = c.req.param('carteId') ?? '';
  const parsed = await parseClientId(c);

  if (!parsed.success) {
    return c.json({ error: 'client_id manquant ou invalide' }, 400);
  }

  const { db, carte, client, latestNotification } = await loadWalletContext(
    carteId,
    parsed.data.client_id,
    'id, nom, logo_url, latitude, longitude, rayon_geo, plan',
  );

  if (!carte) return c.json({ error: 'Carte introuvable' }, 404);

  if (!client) return c.json({ error: 'Client introuvable' }, 404);

  try {
    const { objectId, saveUrl } = await generateGooglePass(
      carte as Parameters<typeof generateGooglePass>[0],
      client,
      latestNotification ?? null,
    );
    await db.from('clients').update({ google_pass_id: objectId }).eq('id', client.id);
    return c.json({ saveUrl });
  } catch (err) {
    console.error('[Google Wallet]', err);
    return c.json({ error: 'Erreur lors de la génération du pass' }, 500);
  }
});
