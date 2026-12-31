import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import webpush from 'web-push';
import { buildVisitMessage } from '../api/services/visit-notification';
import { fakeSupabase, json } from './fake-supabase';

const stamps = { type: 'tampons', tampons_total: 10, recompense_description: '1 café offert' };
const points = { type: 'points', points_recompense: 100, recompense_description: '1 menu' };
const tiers = { type: 'points', rewards_multi_enabled: true, rewards_config: [{ seuil: 50, recompense: 'Une boisson' }, { seuil: 100, recompense: 'Un repas' }] };
const state = (score: number, rewards = 0, nom: string | null = 'Marie Dupont') => ({ nom, points_actuels: score, tampons_actuels: score, recompenses_obtenues: rewards });
const add = (carte: object, from: [number, number?], to: [number, number?], valeur = 1) => buildVisitMessage(carte, state(...from), state(...to), { kind: 'ajout', valeur });

test('un tampon dit où en est le client et ce qu’il va gagner', () => {
  assert.deepEqual(add(stamps, [3], [4]), { titre: '🎉 Nouveau tampon !', body: 'Merci Marie ! Vous en êtes à 4/10. Encore 6 tampons avant : 1 café offert.' });
  assert.equal(buildVisitMessage(stamps, state(8, 0, null), state(9, 0, null), { kind: 'ajout', valeur: 1 }).body, 'Merci ! Vous en êtes à 9/10. Encore 1 tampon avant : 1 café offert.');
  assert.deepEqual(add(points, [20], [40], 20), { titre: '🎉 20 points ajoutés !', body: 'Merci Marie ! Vous avez 40 points. Encore 60 points avant : 1 menu.' });
});

test('la récompense est annoncée une fois, puis seulement rappelée', () => {
  assert.deepEqual(add(stamps, [9], [0, 1]), { titre: '🎁 Récompense gagnée !', body: 'Bravo Marie ! À vous : 1 café offert. Montrez votre carte au commerce pour en profiter.' });
  assert.deepEqual(add(stamps, [0, 1], [1, 1]), { titre: '🎉 Nouveau tampon !', body: 'Merci Marie ! Vous en êtes à 1/10. 🎁 À utiliser : 1 café offert.' });
  assert.match(add(stamps, [9, 1], [0, 2]).titre, /gagnée/);
  assert.match(add(points, [90], [10, 3], 220).body, /À vous : 3 × 1 menu\./);
});

test('un texte trop long est coupé sans abîmer un emoji', () => {
  const { body } = add({ ...stamps, recompense_description: `${'a'.repeat(78)}🎁🎁🎁` }, [3], [4]);
  assert.match(body, /a🎁…\.$/u);
  assert.ok(body.isWellFormed());
});

test('plusieurs récompenses : chaque palier est annoncé quand il est atteint', () => {
  assert.match(add(tiers, [40], [60], 20).body, /À vous : Une boisson\./);
  assert.deepEqual(add(tiers, [60], [70], 10), { titre: '🎉 10 points ajoutés !', body: 'Merci Marie ! Vous avez 70 points. 🎁 À utiliser : Une boisson.' });
  assert.match(add(tiers, [10], [20], 10).body, /Encore 30 points avant : Une boisson\./);
  assert.match(add(tiers, [40], [120], 80).body, /À vous : Une boisson, Un repas\./);
});

test('récompense utilisée : ce qui a été donné et ce qui reste', () => {
  assert.equal(buildVisitMessage(stamps, state(2, 1), state(2, 0), { kind: 'recompense' }).body, '1 café offert. Merci Marie, à bientôt !');
  assert.equal(buildVisitMessage(stamps, state(2, 2), state(2, 1), { kind: 'recompense' }).body, '1 café offert. Il vous en reste 1. Merci Marie, à bientôt !');
  assert.equal(buildVisitMessage(tiers, state(60), state(10), { kind: 'recompense', recompense: 'Une boisson' }).body, 'Une boisson. Il vous reste 10 points. Merci Marie, à bientôt !');
});

// ── Envoi réel par les routes ─────────────────────────────────────────
const owner = '00000000-0000-4000-8000-000000000001';
const customer = '00000000-0000-4000-8000-000000000002';
const tables: Record<string, any[]> = {
  commerces: [{ id: 'shop', user_id: owner, nom: 'Café Léo', plan: 'pro', billing_status: 'active', stripe_subscription_id: 'sub' }],
  points_vente: [{ id: 'pv', commerce_id: 'shop', nom: 'Café Léo', principal: true, actif: true }],
};
let app: Hono;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let sent: Array<{ endpoint: string; title: string; body: string }> = [];
let gone = false;

before(async () => {
  fake = await fakeSupabase(tables, [{ id: owner, email: 'leo@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }], { owner });
  fake.persist = true;
  const keys = webpush.generateVAPIDKeys();
  Object.assign(process.env, { WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey, WEB_PUSH_VAPID_PRIVATE_KEY: keys.privateKey, WEB_PUSH_VAPID_SUBJECT: 'mailto:essai@example.test' });
  // Rien ne part vraiment : on garde seulement ce qui aurait été envoyé.
  webpush.sendNotification = (async (target: { endpoint: string }, payload: string) => {
    if (gone) throw Object.assign(new Error('gone'), { statusCode: 410 });
    sent.push({ endpoint: target.endpoint, ...JSON.parse(payload) });
  }) as unknown as typeof webpush.sendNotification;
  const [{ merchantScanRoutes }, { transactionsRoutes }] = await Promise.all([import('../api/routes/merchant-scan'), import('../api/routes/transactions')]);
  app = new Hono().route('/merchant', merchantScanRoutes).route('/transactions', transactionsRoutes) as Hono;
});
after(() => fake.close());
beforeEach(() => {
  sent = [];
  gone = false;
  tables.transactions = [];
  tables.clients = [{ id: customer, commerce_id: 'shop', point_vente_id: 'pv', nom: 'Marie', points_actuels: 0, tampons_actuels: 8, recompenses_obtenues: 0, cartes: { id: 'carte', nom: 'Café Léo', commerces: { nom: 'Café Léo' }, ...stamps } }];
  tables.web_push_subscriptions = [
    { id: 's1', endpoint: 'https://push.test/marie', p256dh: 'x', auth: 'y', carte_id: 'carte', client_id: customer, enabled: true },
    { id: 's2', endpoint: 'https://push.test/autre', p256dh: 'x', auth: 'y', carte_id: 'carte', client_id: 'autre', enabled: true },
  ];
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const till = (action: string) => app.request(`/merchant/customers/${customer}/${action}`, json({}, { Authorization: 'Bearer owner' }));
const phone = (type: string) => app.request('/transactions', json({ client_id: customer, type, valeur: 1 }, { Authorization: 'Bearer owner' }));

test('une carte complète, passage après passage : le même message sur les deux scanners', async () => {
  for (const step of [() => till('add-point'), () => phone('ajout_tampon'), () => till('add-point'), () => phone('ajout_tampon'), () => till('use-reward')]) {
    const response = await step();
    assert.ok(response.ok, await response.text());
    await settle();
  }
  assert.deepEqual(sent.map((item) => item.title), ['🎉 Nouveau tampon !', '🎁 Récompense gagnée !', '🎉 Nouveau tampon !', '🎉 Nouveau tampon !', '✅ Récompense utilisée'].map((title) => `Café Léo · ${title}`));
  assert.ok(sent.every((item) => item.endpoint.endsWith('/marie')));
  assert.match(sent[3]!.body, /2\/10.*À utiliser : 1 café offert/);
});

test('un abonnement refusé par le navigateur est arrêté, sans gêner la caisse ni un autre client', async () => {
  gone = true;
  assert.equal((await till('add-point')).status, 200);
  await settle();
  assert.deepEqual(tables.web_push_subscriptions!.map((row) => row.enabled), [false, true]);
});
