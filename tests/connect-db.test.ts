// Vérifie Connect sur une vraie base Supabase DE TEST, avec des fiches temporaires supprimées à la fin.
// CONNECT_TEST_HOST doit répéter l'adresse de la base, pour ne jamais viser une autre base par erreur :
//   CONNECT_TEST_HOST=xxxx.supabase.co npm run test:connect:db
import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Hono } from 'hono';
import { createServiceClient } from '../src/lib/supabase';
import { connectRoutes } from '../api/routes/connect';

const host = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL).host : '';
const enabled = Boolean(host) && process.env.CONNECT_TEST_HOST === host && process.env.NODE_ENV !== 'production';
const skip = enabled ? false : 'CONNECT_TEST_HOST ne correspond pas à la base configurée';

const db = createServiceClient();
const app = new Hono().route('/api/connect', connectRoutes);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const terminals: string[] = [];
const clients: string[] = [];
let card: { id: string; commerce_id: string; tampons_total: number };
let point: { id: string };

async function pairingCode(expiresInMs = 60_000) {
  const code = randomBytes(8).toString('hex').toUpperCase().replace(/[01]/g, 'A').slice(0, 8);
  const { error } = await db.from('connect_pairing_codes').insert({
    commerce_id: card.commerce_id, point_vente_id: point.id, code_hash: sha256(code),
    expires_at: new Date(Date.now() + expiresInMs).toISOString(),
  });
  assert.equal(error, null);
  return code;
}

const claim = (code: string) => app.request('/api/connect/claim', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-forwarded-for': randomUUID() },
  body: JSON.stringify({ code, nom: 'Test automatique', platform: 'test', version: '0' }),
});

async function terminal() {
  const response = await claim(await pairingCode());
  assert.equal(response.status, 201);
  const token = (await response.json()).data.token as string;
  const { data } = await db.from('connect_terminals').select('id').eq('token_hash', sha256(token)).single();
  terminals.push(data!.id);
  return token;
}

async function client(tampons: number, recompenses = 0) {
  const { data, error } = await db.from('clients').insert({
    carte_id: card.id, commerce_id: card.commerce_id, point_vente_id: point.id, nom: 'Client temporaire Connect',
    tampons_actuels: tampons, recompenses_obtenues: recompenses,
  }).select('id, wallet_code').single();
  assert.equal(error, null);
  clients.push(data!.id);
  return data as { id: string; wallet_code: string };
}

async function scan(token: string, code: string, mode = 'stamp', requestId: string = randomUUID()) {
  const response = await app.request('/api/connect/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-connect-token': token },
    body: JSON.stringify({ code, mode, request_id: requestId }),
  });
  return { http: response.status, ...(await response.json()) };
}

async function state(id: string) {
  const [balance, history] = await Promise.all([
    db.from('clients').select('tampons_actuels, recompenses_obtenues').eq('id', id).single(),
    db.from('transactions').select('type, points_avant, points_apres, note').eq('client_id', id).order('created_at'),
  ]);
  return { ...balance.data!, history: history.data! };
}

const pass = (id: string, minutes: number) => db.from('connect_operations')
  .update({ created_at: new Date(Date.now() - minutes * 60_000).toISOString() }).eq('client_id', id);

before(async () => {
  if (!enabled) return;
  const cards = await db.from('cartes').select('id, commerce_id, tampons_total').eq('type', 'tampons').limit(1).single();
  card = cards.data!;
  point = (await db.from('points_vente').select('id').eq('commerce_id', card.commerce_id).limit(1).single()).data!;
});

after(async () => {
  if (!enabled) return;
  if (clients.length) await db.from('clients').delete().in('id', clients);
  if (terminals.length) await db.from('connect_terminals').delete().in('id', terminals);
  await db.from('connect_pairing_codes').delete().is('created_by', null).eq('commerce_id', card.commerce_id);
});

test('un code d’association sert une seule fois et expire', { skip }, async () => {
  const code = await pairingCode();
  const results = await Promise.all([claim(code), claim(code), claim(code)]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 401, 401]);
  for (const result of results.filter((entry) => entry.status === 201)) {
    const { data } = await db.from('connect_terminals').select('id').eq('token_hash', sha256((await result.json()).data.token)).single();
    terminals.push(data!.id);
  }
  assert.equal((await claim(await pairingCode(-1000))).status, 401);
});

test('un passage est ajouté une seule fois', { skip }, async () => {
  const [first, second] = [await terminal(), await terminal()];
  const card1 = await client(3);

  // Le même scan envoyé cinq fois en même temps (coupure réseau, renvoi)
  const requestId = randomUUID();
  const copies = await Promise.all(Array.from({ length: 5 }, () => scan(first, card1.wallet_code, 'stamp', requestId)));
  assert.deepEqual(copies.map((copy) => [copy.http, copy.data.status, copy.data.client.solde]), Array(5).fill([200, 'stamped', 4]));
  assert.deepEqual(await state(card1.id), {
    tampons_actuels: 4, recompenses_obtenues: 0,
    history: [{ type: 'ajout_tampon', points_avant: 3, points_apres: 4, note: 'Fidelopass Connect · Test automatique' }],
  });

  // Double lecture, y compris sur une autre caisse du commerce
  assert.equal((await scan(first, card1.wallet_code)).data.status, 'duplicate');
  assert.equal((await scan(second, card1.wallet_code)).data.status, 'duplicate');
  assert.equal((await state(card1.id)).tampons_actuels, 4);

  await pass(card1.id, 4);
  assert.equal((await scan(first, card1.wallet_code)).data.status, 'duplicate');
  await pass(card1.id, 6);
  assert.equal((await scan(first, card1.wallet_code)).data.client.solde, 5);

  // Deux caisses scannent la même carte au même instant
  const card2 = await client(0);
  const race = await Promise.all([scan(first, card2.wallet_code), scan(second, card2.wallet_code)]);
  assert.deepEqual(race.map((entry) => entry.data.status).sort(), ['duplicate', 'stamped']);
  assert.equal((await state(card2.id)).history.length, 1);
});

test('la récompense se gagne puis s’utilise une seule fois', { skip }, async () => {
  const token = await terminal();
  const buyer = await client(card.tampons_total - 1);

  assert.equal((await scan(token, buyer.wallet_code, 'redeem')).code, 'NO_REWARD_AVAILABLE');
  const won = await scan(token, buyer.wallet_code);
  assert.deepEqual([won.data.reward_earned, won.data.client.solde, won.data.client.recompenses], [true, 0, 1]);

  const race = await Promise.all([scan(token, buyer.wallet_code, 'redeem'), scan(token, buyer.wallet_code, 'redeem')]);
  assert.deepEqual(race.map((entry) => entry.http).sort(), [200, 409]);
  assert.equal((await scan(token, buyer.wallet_code, 'inspect')).data.client.recompenses, 0);
  const { recompenses_obtenues: left, history } = await state(buyer.id);
  assert.deepEqual([left, history.map((entry) => entry.type)], [0, ['ajout_tampon', 'recompense']]);
});

test('une caisse retirée ne peut plus rien écrire', { skip }, async () => {
  const token = await terminal();
  const buyer = await client(2);
  await db.from('connect_terminals').update({ revoked_at: new Date().toISOString() }).eq('id', terminals.at(-1)!);
  assert.equal((await scan(token, buyer.wallet_code)).http, 401);
  assert.equal((await state(buyer.id)).history.length, 0);
});
