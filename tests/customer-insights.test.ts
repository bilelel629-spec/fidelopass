import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Hono } from 'hono';
import { customerGroupFilter, isVisit, safeTimeZone, summarizeVisits, type InsightCarte } from '../api/services/customer-insights';
import { fakeSupabase } from './fake-supabase';

const now = new Date('2026-12-31T22:30:00Z'); // 23 h 30 à Paris
const tampons: InsightCarte = { id: 'a', type: 'tampons', tampons_total: 10 };
const move = (client_id: string | null, type: string, created_at: string, note: string | null = null) => ({ client_id, type, note, created_at });

test('une récompense à donner et un client proche du cadeau suivent la carte', () => {
  assert.equal(customerGroupFilter('recompense', [tampons], now), 'and(carte_id.eq.a,recompenses_obtenues.gt.0)');
  assert.equal(customerGroupFilter('bientot', [tampons], now), 'and(carte_id.eq.a,tampons_actuels.gte.8,tampons_actuels.lt.10)');
  assert.equal(customerGroupFilter('bientot', [{ id: 'b', type: 'tampons', tampons_total: 4 }], now), 'and(carte_id.eq.b,tampons_actuels.gte.3,tampons_actuels.lt.4)');
  assert.equal(customerGroupFilter('bientot', [{ id: 'p', type: 'points', points_recompense: 100 }], now), 'and(carte_id.eq.p,points_actuels.gte.80,points_actuels.lt.100)');
  const paliers: InsightCarte = { id: 'm', type: 'points', rewards_multi_enabled: true, rewards_config: [{ seuil: 100, recompense: 'B' }, { seuil: 50, recompense: 'A' }] };
  assert.equal(customerGroupFilter('recompense', [paliers], now), 'and(carte_id.eq.m,points_actuels.gte.50)');
  assert.equal(customerGroupFilter('bientot', [paliers], now), 'and(carte_id.eq.m,points_actuels.gte.40,points_actuels.lt.50),and(carte_id.eq.m,points_actuels.gte.80,points_actuels.lt.100)');
  assert.equal(customerGroupFilter('recompense', [], now), null);
});

test('les absents comptent aussi ceux qui ne sont jamais venus', () => {
  assert.equal(customerGroupFilter('absents', [], now),
    'derniere_visite.lt.2026-12-01T22:30:00.000Z,and(derniere_visite.is.null,created_at.lt.2026-12-01T22:30:00.000Z)');
});

test('une correction ou un bonus automatique n’est pas une venue', () => {
  assert.equal(isVisit({ type: 'ajout_tampon', note: 'Scan caisse mobile' }), true);
  assert.equal(isVisit({ type: 'recompense', note: null }), true);
  for (const note of ['Ajustement manuel', 'Bonus anniversaire automatique', 'Récompense avis Google']) assert.equal(isVisit({ type: 'ajout_points', note }), false);
  assert.equal(isVisit({ type: 'retrait_tampon', note: null }), false);
});

test('un client compte une fois par jour, au jour de la ville du commerce', () => {
  const summary = summarizeVisits([
    move('x', 'ajout_tampon', '2026-12-31T09:00:00Z'), move('x', 'recompense', '2026-12-31T09:01:00Z'),
    move('y', 'ajout_tampon', '2026-12-30T23:15:00Z'), // 0 h 15 le 31 à Paris
    move('x', 'ajout_tampon', '2026-12-20T09:00:00Z'), move('z', 'ajout_tampon', '2026-12-20T09:00:00Z', 'Ajustement manuel'),
    move(null, 'ajout_tampon', '2026-12-31T09:00:00Z'),
  ], 'Europe/Paris', now);
  assert.equal(summary.days.length, 14);
  assert.deepEqual([summary.days[0]!.date, summary.days.at(-1)], ['2026-12-18', { date: '2026-12-31', clients: 2 }]);
  assert.equal(summary.days.find(({ date }) => date === '2026-12-20')!.clients, 1);
  assert.deepEqual([summary.rewards30d, summary.active30d, summary.returning30d], [1, 2, 1]);
  assert.equal(safeTimeZone('n’importe quoi'), 'Europe/Paris');
});

const owner = '00000000-0000-4000-8000-000000000001';
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let app: Hono;
before(async () => {
  fake = await fakeSupabase({
    commerces: [{ id: 'shop', user_id: owner, nom: 'Léo', plan: 'pro', billing_status: 'active', stripe_subscription_id: 'sub' }],
    points_vente: [{ id: 'pv', commerce_id: 'shop', nom: 'Léo', principal: true, actif: true }],
    cartes: [{ ...tampons, commerce_id: 'shop' }, { ...tampons, id: 'voisin', commerce_id: 'autre' }],
    clients: [{ id: 'x', commerce_id: 'shop', point_vente_id: 'pv' }],
    // Plus de 1 000 passages : la lecture doit continuer page après page.
    transactions: Array.from({ length: 1500 }, (_, n) => ({ ...move(`c${n}`, 'ajout_tampon', new Date().toISOString()), commerce_id: 'shop', point_vente_id: 'pv' })),
  }, [{ id: owner, email: 'leo@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }], { owner });
  const [{ dashboardRoutes }, { clientsRoutes }] = await Promise.all([import('../api/routes/dashboard'), import('../api/routes/clients')]);
  app = new Hono().route('/dashboard', dashboardRoutes).route('/clients', clientsRoutes) as Hono;
});
after(() => fake.close());

test('l’accueil lit tous les passages d’un gros commerce, et seulement les siens', async () => {
  const response = await app.request('/dashboard/overview', { headers: { Authorization: 'Bearer owner' } });
  const { data } = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.days.at(-1).clients, 1500);
  for (const { table, query } of fake.reads.filter(({ table }) => ['transactions', 'cartes'].includes(table))) assert.equal(query.get('commerce_id'), 'eq.shop', table);
  assert.equal((await app.request('/dashboard/overview')).status, 401);
});

test('la liste des clients accepte un groupe, et ignore un groupe inconnu', async () => {
  const read = async (groupe: string) => {
    fake.reads.length = 0;
    assert.equal((await app.request(`/clients?groupe=${groupe}&search=ma`, { headers: { Authorization: 'Bearer owner' } })).status, 200);
    return fake.reads.find(({ table }) => table === 'clients')!.query.getAll('or');
  };
  const known = await read('recompense');
  assert.equal(known.length, 2);
  assert.equal(known[1], '(and(carte_id.eq.a,recompenses_obtenues.gt.0))');
  assert.equal((await read('x),id.neq.(1')).length, 1);
});
