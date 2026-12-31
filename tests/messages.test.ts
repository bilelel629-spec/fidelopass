import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import webpush from 'web-push';
import { isMessageFor, latestMessageFor, sentToEveryoneOr } from '../api/services/wallet-message';
import { googleReviewLink } from '../src/lib/google-review';
import { fakeSupabase, json } from './fake-supabase';

test('un message d’anniversaire ne s’affiche que chez le client concerné', () => {
  const anniversaire = { titre: 'Joyeux anniversaire', message: 'Bonus', type: 'birthday_auto', created_at: '2026-12-31T09:01:00Z' };
  const offre = { titre: 'Offre', message: 'Ce soir', type: 'promo', created_at: '2026-12-30T09:00:00Z' };
  assert.equal(latestMessageFor([anniversaire, offre], { date_naissance: '1990-12-31' }), anniversaire);
  assert.equal(latestMessageFor([anniversaire, offre], { date_naissance: '1990-06-02' }), offre);
  assert.equal(latestMessageFor([anniversaire], { date_naissance: null }), null);
  // Juste après minuit à Paris, il est encore la veille en temps universel.
  assert.ok(isMessageFor({ type: 'birthday_auto', created_at: '2026-06-01T22:30:00Z' }, { date_naissance: '1990-06-02' }));
});

test('la demande d’avis ne s’affiche que chez le client inscrit une heure avant', () => {
  const avis = { type: 'review_auto', created_at: '2026-12-31T12:02:00Z' };
  assert.ok(isMessageFor(avis, { created_at: '2026-12-31T11:00:00Z' }));
  assert.ok(!isMessageFor(avis, { created_at: '2026-12-31T11:40:00Z' }));
  assert.ok(!isMessageFor(avis, { created_at: '2025-01-01T11:00:00Z' }));
  assert.ok(!isMessageFor(avis, {}));
});

test('seul un vrai lien Google est accepté', () => {
  assert.equal(googleReviewLink(' maps.app.goo.gl/abc '), 'https://maps.app.goo.gl/abc');
  for (const lien of ['https://g.page/r/xyz/review', 'https://www.google.fr/maps/place/x', 'https://search.google.com/local/writereview?placeid=1', 'https://google.co.uk/maps', 'https://share.google/abc']) assert.equal(googleReviewLink(lien), lien);
  for (const lien of ['', 'mon commerce', 'https://google.com.pirate.test/x', 'https://pirate.test/google.com', 'javascript:alert(1)', 'https://user@pirate.test']) assert.equal(googleReviewLink(lien), null, lien);
});

// ── Les routes, sans que rien ne parte vraiment ───────────────────────
const owner = '00000000-0000-4000-8000-000000000001';
const tables: Record<string, any[]> = {};
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let app: Hono;
let sent: string[] = [];
const auth = { Authorization: 'Bearer owner' };
const patch = (path: string, body: unknown) => app.request(path, { ...json(body, auth), method: 'PATCH' });
const carte = () => tables.cartes![0];

before(async () => {
  fake = await fakeSupabase(tables, [{ id: owner, email: 'leo@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }], { owner });
  fake.persist = true;
  const keys = webpush.generateVAPIDKeys();
  Object.assign(process.env, { WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey, WEB_PUSH_VAPID_PRIVATE_KEY: keys.privateKey, WEB_PUSH_VAPID_SUBJECT: 'mailto:essai@example.test' });
  webpush.sendNotification = (async (target: { endpoint: string }) => { sent.push(target.endpoint); }) as unknown as typeof webpush.sendNotification;
  app = new Hono().route('/', (await import('../api/routes/notifications')).notificationsRoutes) as Hono;
});
after(() => fake.close());
beforeEach(() => {
  sent = [];
  Object.assign(tables, {
    commerces: [{ id: 'shop', user_id: owner, nom: 'Café Léo', plan: 'pro', billing_status: 'active', stripe_subscription_id: 'sub', review_auto_enabled: false }],
    points_vente: [{ id: 'pv', commerce_id: 'shop', nom: 'Café Léo', principal: true, actif: true }],
    cartes: [{ id: 'carte', commerce_id: 'shop', point_vente_id: 'pv', nom: 'Café Léo', type: 'tampons', actif: true, push_icon_bg_color: '#123456', google_maps_url: null }],
    clients: Array.from({ length: 1200 }, (_, i) => ({ id: `c${i}`, commerce_id: 'shop', point_vente_id: 'pv', google_pass_id: null, apple_pass_serial: i < 3 ? `c${i}` : null })),
    web_push_subscriptions: Array.from({ length: 1100 }, (_, i) => ({ id: `s${i}`, commerce_id: 'shop', point_vente_id: 'pv', client_id: `c${i + 100}`, carte_id: 'carte', endpoint: `https://push.test/${i}`, p256dh: 'x', auth: 'y', enabled: true })),
    apple_pass_registrations: [{ client_id: 'c0', push_token: 't0', pass_type_identifier: 'p' }],
    notifications: [],
  });
});

test('au-delà de 1 000 clients, tout le monde reçoit le message', async () => {
  const resume = await (await app.request('/summary', { headers: auth })).json();
  // Les deux clients qui ont retiré leur carte de l'iPhone ne comptent pas.
  assert.equal(resume.data.reachable, 1101);
  const reponse = await app.request('/', json({ titre: 'Offre', message: 'Ce soir' }, auth));
  assert.equal(reponse.status, 201);
  const resultat = await reponse.json();
  assert.equal(new Set(sent).size, 1100);
  // L'iPhone n'a pas répondu dans cet essai : il n'est pas annoncé comme servi.
  assert.deepEqual([resultat.nb_destinataires, resultat.nb_delivrees], [1101, 1100]);
  assert.equal(carte().push_icon_bg_color, '#123456', 'la couleur choisie est gardée');
});

test('l’avis automatique demande un lien Google', async () => {
  assert.equal((await patch('/review-reminder-settings', { enabled: true })).status, 400);
  assert.equal((await patch('/review-reminder-settings', { enabled: true, google_maps_url: 'https://pirate.test' })).status, 400);
  assert.deepEqual([carte().google_maps_url, tables.commerces![0].review_auto_enabled], [null, false]);
  assert.equal((await patch('/review-reminder-settings', { enabled: true, google_maps_url: 'g.page/r/xyz' })).status, 200);
  assert.deepEqual([carte().google_maps_url, tables.commerces![0].review_auto_enabled], ['https://g.page/r/xyz', true]);
  const { data } = await (await app.request('/review-reminder-settings', { headers: auth })).json();
  assert.deepEqual([data.enabled, data.google_maps_url, data.has_active_card], [true, 'https://g.page/r/xyz', true]);
  assert.equal((await patch('/review-reminder-settings', { enabled: false })).status, 200);
  assert.equal(carte().google_maps_url, 'https://g.page/r/xyz');
});

test('la formule Starter ne peut pas activer les messages automatiques', async () => {
  tables.commerces![0].plan = 'starter';
  assert.equal((await patch('/review-reminder-settings', { enabled: true, google_maps_url: 'g.page/r/xyz' })).status, 403);
  assert.equal(carte().google_maps_url, null);
});

// ── Envois ciblés ─────────────────────────────────────────────────────
const vieux = new Date(Date.now() - 40 * 86_400_000).toISOString();
const hier = new Date(Date.now() - 86_400_000).toISOString();
let visiteur = 0;
/** Une adresse différente à chaque envoi : la limite de cinq par minute n'est pas testée ici. */
const envoi = (body: unknown) => json(body, { ...auth, 'x-forwarded-for': `10.0.0.${++visiteur}` });
function groupes() {
  Object.assign(carte(), { tampons_total: 10 });
  tables.clients = [
    { id: 'gagne', tampons_actuels: 2, recompenses_obtenues: 1, derniere_visite: hier },
    { id: 'presque', tampons_actuels: 9, recompenses_obtenues: 0, derniere_visite: hier },
    { id: 'absent', tampons_actuels: 1, recompenses_obtenues: 0, derniere_visite: vieux },
    { id: 'injoignable', tampons_actuels: 1, recompenses_obtenues: 0, derniere_visite: vieux },
  ].map((client) => ({ commerce_id: 'shop', point_vente_id: 'pv', carte_id: 'carte', google_pass_id: null, apple_pass_serial: null, created_at: vieux, ...client }));
  tables.web_push_subscriptions = ['gagne', 'presque', 'absent'].map((id) => ({ id, commerce_id: 'shop', point_vente_id: 'pv', client_id: id, carte_id: 'carte', endpoint: `https://push.test/${id}`, p256dh: 'x', auth: 'y', enabled: true }));
}

test('un envoi ciblé ne part qu’aux clients du groupe', async () => {
  groupes();
  const { data } = await (await app.request('/summary', { headers: auth })).json();
  assert.deepEqual([data.reachable, data.targeting, data.groups], [3, true, { recompense: 1, bientot: 1, absents: 1 }]);
  for (const [groupe, id] of [['recompense', 'gagne'], ['bientot', 'presque'], ['absents', 'absent']] as const) {
    sent = [];
    const reponse = await app.request('/', envoi({ titre: 'Offre', message: 'Pour vous', groupe }));
    assert.equal(reponse.status, 201);
    const corps = await reponse.json();
    assert.deepEqual([sent, corps.nb_destinataires], [[`https://push.test/${id}`], 1]);
    const ligne = tables.notifications!.at(-1);
    assert.deepEqual([ligne.groupe, ligne.destinataires], [groupe, [id]]);
  }
});

test('un envoi ciblé reste caché sur la carte des autres clients', async () => {
  groupes();
  await app.request('/', envoi({ titre: 'Offre', message: 'Pour vous', groupe: 'absents' }));
  await app.request('/', envoi({ titre: 'Fermeture', message: 'Lundi' }));
  assert.equal(tables.notifications![1].destinataires, undefined);
  const { createServiceClient } = await import('../src/lib/supabase');
  const vus = async (id: string) => ((await createServiceClient().from('notifications').select('titre').or(sentToEveryoneOr(id))).data ?? []).map((ligne) => ligne.titre);
  assert.deepEqual([await vus('absent'), await vus('gagne')], [['Offre', 'Fermeture'], ['Fermeture']]);
});

test('groupe vide, inconnu ou formule Starter : rien ne part', async () => {
  groupes();
  tables.clients = tables.clients!.filter((client) => client.id !== 'gagne');
  assert.equal((await app.request('/', envoi({ titre: 'Offre', message: 'Pour vous', groupe: 'recompense' }))).status, 409);
  assert.equal((await app.request('/', envoi({ titre: 'Offre', message: 'Pour vous', groupe: 'tous' }))).status, 400);
  tables.commerces![0].plan = 'starter';
  assert.equal((await app.request('/', envoi({ titre: 'Offre', message: 'Pour vous', groupe: 'absents' }))).status, 403);
  assert.equal((await (await app.request('/summary', { headers: auth })).json()).data.groups, null);
  assert.deepEqual([sent, tables.notifications], [[], []]);
});
