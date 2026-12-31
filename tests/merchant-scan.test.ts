import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import { fakeSupabase, json } from './fake-supabase';

const owner = '00000000-0000-4000-8000-000000000001';
const customer = (id: string, type: 'points' | 'tampons', commerce_id = 'shop') => ({
  id, commerce_id, point_vente_id: 'pv', nom: 'Marie', points_actuels: type === 'points' ? 40 : 0, tampons_actuels: type === 'points' ? 0 : 9, recompenses_obtenues: 0,
  cartes: { id: 'carte', nom: 'Café Léo', type, tampons_total: 10, points_recompense: 100, recompense_description: '1 café offert' },
});
const tables: Record<string, any[]> = {
  commerces: [{ id: 'shop', user_id: owner, nom: 'Café Léo', plan: 'pro', billing_status: 'active', stripe_subscription_id: 'sub' }],
  points_vente: [{ id: 'pv', commerce_id: 'shop', nom: 'Café Léo', principal: true, actif: true }],
};
let app: Hono;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;

before(async () => {
  fake = await fakeSupabase(tables, [{ id: owner, email: 'leo@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }], { owner });
  fake.persist = true;
  const { merchantScanRoutes } = await import('../api/routes/merchant-scan');
  app = new Hono().route('/merchant', merchantScanRoutes) as Hono;
});
after(() => fake.close());
beforeEach(() => {
  tables.clients = [customer('points', 'points'), customer('tampons', 'tampons'), customer('ailleurs', 'points', 'autre')];
  tables.transactions = [];
});

const add = (id: string, body?: unknown) => app.request(`/merchant/customers/${id}/add-point`, {
  ...json(body ?? {}, { Authorization: 'Bearer owner' }), ...(body === undefined ? { body: undefined } : {}),
});

test('ajoute le nombre de points choisi, en une seule ligne d’historique', async () => {
  const response = await add('points', { valeur: 20 });
  const payload = await response.json();
  assert.equal(response.status, 200, JSON.stringify(payload));
  assert.equal(payload.message, '+20 points ajoutés.');
  assert.equal(payload.data.client.points_actuels, 60);
  assert.deepEqual(tables.transactions.map((row) => [row.type, row.valeur]), [['ajout_points', 20]]);
});

test('sans nombre, ajoute un point comme avant', async () => {
  assert.equal((await (await add('points')).json()).message, '+1 point ajouté.');
  assert.equal(tables.clients[0].points_actuels, 41);
});

test('une carte à tampons n’avance que d’un tampon, même si un nombre est envoyé', async () => {
  const payload = await (await add('tampons', { valeur: 20 })).json();
  assert.equal(payload.message, '+1 tampon ajouté.');
  assert.equal(payload.data.client.recompenses_obtenues, 1);
  assert.equal(tables.transactions[0].valeur, 1);
});

test('refuse un nombre impossible et le client d’un autre commerce', async () => {
  for (const valeur of [0, -5, 1.5, 10001, '20']) assert.equal((await add('points', { valeur })).status, 400, String(valeur));
  assert.equal((await add('ailleurs', { valeur: 5 })).status, 403);
  assert.deepEqual(tables.transactions, []);
});
