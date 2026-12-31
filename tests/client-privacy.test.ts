import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import { fakeSupabase, json, type Row } from './fake-supabase';

const card = '00000000-0000-4000-8000-000000000001';
const person = (id: string, telephone: string, extra: Row = {}) => ({
  id, carte_id: card, commerce_id: 'shop', point_vente_id: 'point', nom: 'Zoé Martin', telephone, telephone_e164: `+33${telephone.slice(1)}`,
  email: 'private@example.test', date_naissance: '1990-05-12', wallet_code: `FID-${id}`, apple_auth_token: 'jeton-secret', fcm_token: 'appareil', push_enabled: true,
  cartes: { id: card, actif: true, type: 'tampons', tampons_total: 10 }, ...extra,
});
const tables = {
  cartes: [{ id: card, commerce_id: 'shop', point_vente_id: 'point', actif: true, type: 'tampons' }],
  commerces: [{ id: 'shop', plan: 'pro', nom: 'Boutique' }],
  clients: [person('LISTE', '0600000005', { nom: 'Zoé', date_naissance: null }), person('COMPOSE', '0600000004', { nom: 'Jean-Pierre' }), person('DATE', '0600000001'), person('NODATE', '0600000002', { date_naissance: null }), person('BRUTE', '0600000003')],
};
let app: Hono;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
before(async () => {
  fake = await fakeSupabase(tables, [], {});
  const { clientsRoutes } = await import('../api/routes/clients');
  app = new Hono().route('/clients', clientsRoutes) as Hono;
});
after(() => fake.close());
beforeEach(() => { fake.writes.length = 0; });

const join = (telephone: string, nom: string, date_naissance?: string, ip = `${Math.random()}`) => app.request('/clients',
  json({ carte_id: card, telephone, nom, date_naissance, email: 'pirate@example.test', fcm_token: 'pirate' }, { 'x-real-ip': ip }));
const privateWords = /private@|jeton-secret|appareil|1990-05-12|0600000/;

test('connaître un numéro ne montre pas la fiche et ne la modifie pas', async () => {
  for (const [nom, date] of [['Pirate', undefined], ['Zoé', undefined], ['Pirate', '1990-05-12']] as const) {
    const response = await join('0600000001', nom, date);
    const text = await response.text();
    assert.equal(response.status, 409);
    assert.doesNotMatch(text, privateWords);
    assert.doesNotMatch(text, /FID-|Martin/);
  }
  assert.deepEqual(fake.writes, []);
});

test('le vrai client retrouve sa carte, sans que sa fiche soit modifiée ni exposée', async () => {
  for (const [telephone, nom, date, code] of [
    ['06 00 00 00 01', ' zoe ', '1990-05-12', 'FID-DATE'], ['+33600000002', 'ZOÉ', undefined, 'FID-NODATE'],
  ] as const) {
    const response = await join(telephone, nom, date);
    const text = await response.text();
    assert.equal(response.status, 200, text);
    assert.equal(JSON.parse(text).data.wallet_code, code);
    assert.doesNotMatch(text, privateWords);
  }
  assert.deepEqual(fake.writes, []);
});

test('le prénom est reconnu malgré le tiret, l’ordre ou le nom de famille', async () => {
  for (const nom of ['Jean Pierre', 'jeanpierre', 'Martin Jean-Pierre', 'JEAN-PIERRE MARTIN']) {
    assert.equal((await join('0600000004', nom, '1990-05-12')).status, 200, nom);
  }
  for (const nom of ['Paul', '-', 'Je']) assert.equal((await join('0600000004', nom, '1990-05-12')).status, 409, nom);
});

test('une liste de prénoms ne compte pas comme un prénom', async () => {
  // Fiche sans date de naissance : le prénom est la seule preuve demandée.
  for (const nom of ['Adam Karim Lina Zoé Hugo Emma Paul Sarah', 'Paul Zoé Hugo', 'Paul-Zoé-Hugo', 'Zoé, Paul, Hugo']) {
    assert.equal((await join('0600000005', nom)).status, 409, nom);
  }
  assert.equal((await join('0600000005', 'Zoé Martin')).status, 200);
});

test('un tiers est arrêté après 5 essais, sans bloquer le vrai client', async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await join('0600000003', 'Zoé', '1980-01-01', 'tiers')).status, 409);
  const blocked = await join('0600000003', 'Zoé', '1990-05-12', 'tiers');
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /Trop d’essais/);
  assert.equal((await join('0600000003', 'Zoé', '1990-05-12', 'client')).status, 200);
});

test('des essais répartis sur beaucoup de connexions sont arrêtés aussi', async () => {
  for (let attempt = 0; attempt < 45; attempt += 1) assert.equal((await join('0600000003', 'Zoé', '1980-01-01')).status, 409);
  assert.equal((await join('0600000003', 'Zoé', '1990-05-12')).status, 429);
});

test('changer X-Forwarded-For ne contourne pas la limite par connexion', async () => {
  const statuses = [];
  for (let index = 0; index < 25; index += 1) {
    statuses.push((await app.request('/clients', json({}, { 'x-real-ip': '192.0.2.1', 'x-forwarded-for': `${index}` }))).status);
  }
  assert.deepEqual([statuses.filter((status) => status === 400).length, statuses.filter((status) => status === 429).length], [20, 5]);
});

test('une nouvelle carte est créée normalement, sans renvoyer les données privées', async () => {
  const response = await join('0600000009', 'Léo', '2000-01-01');
  const { data } = await response.json();
  assert.equal(response.status, 201);
  assert.deepEqual(Object.keys(data).sort(), ['id', 'nom', 'push_enabled', 'wallet_code']);
  assert.equal(fake.writes.filter((write) => write.path === '/rest/v1/clients').length, 1);
});

test('la carte publique ne donne ni téléphone ni date de naissance', async () => {
  const response = await app.request(`/clients/public/DATE?carte_id=${card}`);
  const text = await response.text();
  assert.equal(response.status, 200, text);
  assert.doesNotMatch(text, privateWords);
});

test('un client coupe ses notifications, mais personne ne peut le faire à sa place', async () => {
  const endpoint = 'https://push.example.test/secret';
  Object.assign(tables, { web_push_subscriptions: [
    { id: 'tel', client_id: 'DATE', endpoint, enabled: true }, { id: 'ordi', client_id: 'DATE', endpoint: `${endpoint}-2`, enabled: true },
    { id: 'autre', client_id: 'NODATE', endpoint: `${endpoint}-3`, enabled: true },
  ] });
  const stop = (id: string, body: Row) => app.request(`/clients/${id}/web-push`, { ...json(body), method: 'DELETE' });
  assert.equal((await stop('DATE', {})).status, 400);
  assert.equal((await stop('DATE', { endpoint: 'https://push.example.test/devine' })).status, 404);
  assert.equal((await stop('DATE', { endpoint: `${endpoint}-3` })).status, 404);
  assert.deepEqual(fake.writes, []);

  fake.persist = true;
  try {
    assert.equal((await stop('DATE', { endpoint })).status, 200);
    const rows = (tables as Record<string, Row[]>).web_push_subscriptions!;
    assert.deepEqual(rows.map((row) => row.enabled), [false, false, true]);
    assert.equal(tables.clients.find((row: Row) => row.id === 'DATE')!.push_enabled, false);
  } finally { fake.persist = false; }
});
