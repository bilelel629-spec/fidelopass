import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import { fakeSupabase, json } from './fake-supabase';

const owner = '00000000-0000-4000-8000-000000000001';
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const customer = (n: number, type: 'points' | 'tampons', values: Record<string, unknown> = {}) => ({
  id: id(n), commerce_id: 'shop', point_vente_id: 'pv', nom: 'Marie', points_actuels: 0, tampons_actuels: 0, recompenses_obtenues: 0,
  cartes: { id: 'carte', commerce_id: 'shop', nom: 'Café Léo', type, tampons_total: 10, points_recompense: 100, recompense_description: '1 café offert', couleur_fond: '#f3e4d3' },
  ...values,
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
  const [{ clientsRoutes }, { transactionsRoutes }] = await Promise.all([import('../api/routes/clients'), import('../api/routes/transactions')]);
  app = new Hono().route('/clients', clientsRoutes).route('/transactions', transactionsRoutes) as Hono;
});
after(() => fake.close());
beforeEach(() => {
  tables.clients = [
    customer(1, 'tampons', { tampons_actuels: 3 }),
    customer(2, 'tampons', { recompenses_obtenues: 1 }),
    customer(3, 'points', { points_actuels: 5, recompenses_obtenues: 1 }),
    customer(4, 'tampons', { commerce_id: 'autre', tampons_actuels: 3 }),
  ];
  tables.transactions = [];
});

const headers = { Authorization: 'Bearer owner' };
const adjust = async (n: number, body: Record<string, unknown>) => {
  const response = await app.request(`/clients/${id(n)}/adjust`, { ...json(body, headers), method: 'PATCH' });
  return { status: response.status, body: await response.json() };
};
const balance = (n: number) => {
  const row = tables.clients!.find((item) => item.id === id(n))!;
  return [row.points_actuels, row.tampons_actuels, row.recompenses_obtenues];
};

test('un retrait simple enlève seulement ce qui est demandé', async () => {
  assert.equal((await adjust(1, { delta: -2 })).status, 200);
  assert.deepEqual(balance(1), [0, 1, 0]);
  assert.deepEqual(tables.transactions!.map((row) => [row.type, row.valeur, row.points_avant, row.points_apres]), [['retrait_tampon', 2, 3, 1]]);
});

test('on ne retire pas plus que le solde, et rien n’est inscrit dans l’historique', async () => {
  const refused = await adjust(1, { delta: -4 });
  assert.deepEqual([refused.status, refused.body.error], [400, 'Ce client n’a que 3 tampons.']);
  assert.deepEqual([balance(1), tables.transactions], [[0, 3, 0], []]);
});

test('le tampon de trop qui a complété la carte se corrige, après accord', async () => {
  const asked = await adjust(2, { delta: -1 });
  assert.deepEqual([asked.status, asked.body.code, asked.body.solde, asked.body.objectif], [409, 'REWARD_TAKEN_BACK', 9, 10]);
  assert.deepEqual([balance(2), tables.transactions], [[0, 0, 1], []]);

  const done = await adjust(2, { delta: -1, reprendre_recompense: true });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(balance(2), [0, 9, 0]);
  assert.equal(tables.transactions![0].note, 'Ajustement manuel : récompense reprise');
});

test('même correction en points, sans descendre sous une seule récompense', async () => {
  assert.equal((await adjust(3, { delta: -20, reprendre_recompense: true })).status, 200);
  assert.deepEqual(balance(3), [85, 0, 0]);
  assert.equal((await adjust(3, { delta: -200, reprendre_recompense: true })).status, 400);
});

test('un ancien solde resté au seuil rend sa récompense, sans en offrir une deuxième', async () => {
  Object.assign(tables.clients![0], { tampons_actuels: 10, recompenses_obtenues: 1 });
  assert.equal((await adjust(1, { delta: -1 })).body.code, 'REWARD_TAKEN_BACK');
  assert.equal((await adjust(1, { delta: -1, reprendre_recompense: true })).status, 200);
  assert.deepEqual(balance(1), [0, 9, 0]);
});

test('deux retraits en même temps ne retirent jamais plus que ce que dit l’historique', async () => {
  const results = await Promise.all([adjust(1, { delta: -2 }), adjust(1, { delta: -2 })]);
  const accepted = results.filter((result) => result.status === 200).length;
  assert.equal(accepted, 1);
  assert.deepEqual([balance(1), tables.transactions!.length], [[0, 1, 0], 1]);
});

test('le client d’un autre commerce reste intouchable', async () => {
  assert.equal((await adjust(4, { delta: -1 })).status, 404);
  assert.deepEqual(balance(4), [0, 3, 0]);
});

test('une correction renvoie à Google la carte entière, pas seulement le solde', async () => {
  fake.reads.length = 0;
  await adjust(1, { delta: -1 });
  const select = fake.reads.find((read) => read.table === 'clients')!.query.get('select')!;
  for (const column of ['nom', 'couleur_fond', 'logo_url', 'strip_url', 'label_client', 'vip_tiers', 'branding_powered_by_enabled', 'commerce_id']) {
    assert.match(select, new RegExp(`cartes\\(.*\\b${column}\\b`), column);
  }
});

test('l’historique se filtre, se limite et dit s’il en reste', async () => {
  const row = (n: number, type: string, client = id(1), commerce_id = 'shop') => ({ id: `t${n}`, commerce_id, point_vente_id: 'pv', client_id: client, type, valeur: 1 });
  tables.transactions = [row(1, 'ajout_tampon'), row(2, 'retrait_tampon'), row(3, 'recompense', id(2)), row(4, 'ajout_tampon', id(2)), row(5, 'ajout_tampon', id(4), 'autre')];
  const list = async (query: string) => {
    const response = await app.request(`/transactions?${query}`, { headers });
    const body = await response.json();
    return [response.status, (body.data ?? []).map((item: any) => item.id).join(), body.has_more];
  };
  assert.deepEqual(await list(''), [200, 't1,t2,t3,t4', false]);
  assert.match(fake.reads.at(-1)!.query.get('select')!, /clients\(nom,wallet_code\)/);
  assert.deepEqual(await list('famille=ajouts&limit=1'), [200, 't1', true]);
  assert.deepEqual(await list('famille=ajouts&limit=1&offset=1'), [200, 't4', false]);
  assert.deepEqual(await list('famille=corrections'), [200, 't2', false]);
  assert.deepEqual(await list(`client_id=${id(2)}`), [200, 't3,t4', false]);
  assert.equal((await list('famille=constructor'))[0], 200);
  assert.equal((await list('client_id=x'))[0], 400);
});

test('la recherche accepte une virgule et un téléphone écrit avec des espaces', async () => {
  const filter = async (search: string) => {
    assert.equal((await app.request(`/clients?search=${encodeURIComponent(search)}`, { headers })).status, 200);
    return fake.reads.at(-1)!.query.get('or') ?? '';
  };
  assert.equal(await filter('Dupont, Marie'), '(nom.ilike.%Dupont Marie%,email.ilike.%Dupont Marie%,wallet_code.ilike.%Dupont Marie%)');
  assert.match(await filter('06 12 34'), /telephone\.ilike\.%61234%/);
  assert.equal(await filter('(%)'), '');
});
