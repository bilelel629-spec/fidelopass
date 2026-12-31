import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import Stripe from 'stripe';
import { fakeSupabase, json } from './fake-supabase';

const confirmed = '2026-01-01T00:00:00Z';
const users = [
  { id: '00000000-0000-4000-8000-000000000001', email: 'owner@example.test', email_confirmed_at: confirmed, last_sign_in_at: confirmed, user_metadata: {} },
  { id: '00000000-0000-4000-8000-000000000002', email: 'fresh@example.test', email_confirmed_at: confirmed, last_sign_in_at: null, user_metadata: { source: 'reseller' } },
  { id: '00000000-0000-4000-8000-000000000003', email: 'new@example.test', email_confirmed_at: confirmed, last_sign_in_at: confirmed, user_metadata: {} },
  { id: '00000000-0000-4000-8000-000000000004', email: 'shop@example.test', email_confirmed_at: null, last_sign_in_at: null, user_metadata: {} },
  { id: '00000000-0000-4000-8000-000000000005', email: 'empty@example.test', email_confirmed_at: null, last_sign_in_at: null, user_metadata: {} },
  { id: '00000000-0000-4000-8000-000000000006', email: 'reseller@example.test', email_confirmed_at: confirmed, last_sign_in_at: confirmed, user_metadata: {} },
];
const tables = {
  commerces: [
    { id: 'shop-owner', user_id: '00000000-0000-4000-8000-000000000001', nom: 'Boucherie', billing_status: 'active' },
    { id: 'shop-fresh', user_id: '00000000-0000-4000-8000-000000000002', nom: 'Nouveau', billing_status: 'unpaid' },
    { id: 'shop-new', user_id: '00000000-0000-4000-8000-000000000003', nom: 'Vide', billing_status: 'unpaid' },
    { id: 'shop-pending', user_id: '00000000-0000-4000-8000-000000000004', nom: 'Non activé', billing_status: 'active' },
  ],
  reseller_merchants: [
    { id: 'rm-owner', merchant_id: 'shop-owner', merchant_email: 'owner@example.test', stripe_checkout_session_id: 'cs_test_owner_session' },
    { id: 'rm-fresh', merchant_id: 'shop-fresh', merchant_email: 'fresh@example.test', stripe_checkout_session_id: 'cs_test_fresh_session' },
  ],
  resellers: [{
    id: 'reseller', user_id: '00000000-0000-4000-8000-000000000006', public_slug: 'demo', status: 'approved', public_link_enabled: true, public_signup_enabled: true,
    currency: 'eur', country: 'France', brand_name: 'Demo',
  }],
  reseller_public_plan_prices: [{
    reseller_id: 'reseller', plan: 'starter', is_enabled: true, public_price_cents: 9900, platform_fee_cents: 5900, reseller_margin_cents: 4000, currency: 'eur',
  }],
};

let app: Hono;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let stripeSession: Record<string, unknown> = {};
const accountWrites = () => fake.writes.filter((write) => write.path.startsWith('/auth/v1/admin/') || write.path === '/rest/v1/commerces');

before(async () => {
  fake = await fakeSupabase(tables, users, { 'token-owner': '00000000-0000-4000-8000-000000000001', 'token-new': '00000000-0000-4000-8000-000000000003', 'token-reseller': '00000000-0000-4000-8000-000000000006' });
  // Aucun appel réel à Stripe pendant ces tests.
  (Stripe as any).StripeResource.prototype._makeRequest = async (method: string) => {
    if (method === 'GET') return stripeSession;
    return { id: 'stripe-fixture', url: 'https://checkout.stripe.test/session' };
  };
  const [{ publicResellerRoutes }, { resellerRoutes }, { authRoutes }] = await Promise.all([
    import('../api/routes/public-reseller'), import('../api/routes/reseller'), import('../api/routes/auth'),
  ]);
  app = new Hono().route('/public', publicResellerRoutes).route('/reseller', resellerRoutes).route('/auth', authRoutes) as Hono;
});
after(() => fake.close());
beforeEach(() => { fake.writes.length = 0; stripeSession = {}; });

const setup = (session_id: string) => app.request('/public/setup-account', json({ session_id, password: 'mot-de-passe-choisi' }));
const signup = (email: string, token?: string) => app.request('/public/demo/checkout',
  json({ commerce_name: 'Boutique inconnue', email, plan: 'starter' }, token ? { Authorization: `Bearer ${token}` } : {}));

test('un lien de paiement ne permet ni de choisir un mot de passe, ni de lire une adresse', async () => {
  for (const [id, session] of [['rm-owner', 'cs_test_owner_session'], ['rm-fresh', 'cs_test_fresh_session']]) {
    stripeSession = { status: 'complete', metadata: { reseller_merchant_id: id } };
    assert.equal((await setup(session)).status, 404);
    const status = await app.request(`/public/session-status?session_id=${session}`);
    assert.equal(status.status, 200);
    assert.doesNotMatch(await status.text(), /@example/);
  }
  assert.deepEqual(accountWrites(), []);
});

test('le paiement revendeur exige d’être connecté, et ne touche aucun compte sinon', async () => {
  assert.equal((await signup('owner@example.test')).status, 401);
  assert.equal((await signup('owner@example.test', 'faux-jeton')).status, 401);
  assert.deepEqual(accountWrites(), []);
});

test('un commerce actif n’est jamais écrasé par une inscription revendeur', async () => {
  assert.equal((await signup('owner@example.test', 'token-owner')).status, 400);
  assert.deepEqual(accountWrites(), []);
});

test('un nouveau commerçant connecté arrive au paiement, avec son adresse vérifiée', async () => {
  const response = await signup('owner@example.test', 'token-new');
  assert.equal(response.status, 200, await response.clone().text());
  assert.ok((await response.json()).url);
  const shop = fake.writes.find((write) => write.path === '/rest/v1/commerces')!;
  assert.equal(shop.method, 'PATCH');
  assert.equal(shop.body.email, 'new@example.test');
});

test('un revendeur ne peut pas reprendre un compte existant', async () => {
  for (const creation_mode of ['direct', 'invite']) {
    const response = await app.request('/reseller/merchants', json({
      commerce_name: 'Reprise', email: 'OWNER@example.test', plan: 'starter', price_cents: 9900, payment_mode: 'cash', creation_mode, activate_now: true,
    }, { Authorization: 'Bearer token-reseller' }));
    assert.equal(response.status, 409, await response.clone().text());
  }
  assert.deepEqual(accountWrites(), []);
});

test('une nouvelle inscription n’efface jamais un compte qui possède un commerce', async () => {
  const register = (email: string) => app.request('/auth/register', json({ email, password: 'mot-de-passe' }));
  assert.equal((await register('shop@example.test')).status, 409);
  assert.deepEqual(accountWrites(), []);
  // Une inscription abandonnée et vide peut toujours recommencer.
  await register('empty@example.test');
  assert.deepEqual(accountWrites().filter((write) => write.method === 'DELETE').map((write) => write.path), ['/auth/v1/admin/users/00000000-0000-4000-8000-000000000005']);
});

test('si la recherche de compte échoue, le revendeur ne peut rien créer', async () => {
  fake.failUserLookup = true;
  const response = await app.request('/reseller/merchants', json({
    commerce_name: 'Reprise', email: 'owner@example.test', plan: 'starter', price_cents: 9900, payment_mode: 'cash', creation_mode: 'direct', activate_now: true,
  }, { Authorization: 'Bearer token-reseller' }));
  fake.failUserLookup = false;
  assert.equal(response.status, 503);
  assert.deepEqual(fake.writes, []);
});

test('un commerçant jamais activé peut être ajouté à nouveau par un revendeur', async () => {
  const response = await app.request('/reseller/merchants', json({
    commerce_name: 'Nouveau', email: 'fresh@example.test', plan: 'starter', price_cents: 9900, payment_mode: 'cash', creation_mode: 'direct', activate_now: false,
  }, { Authorization: 'Bearer token-reseller' }));
  assert.ok(response.ok, await response.clone().text());
  assert.deepEqual(fake.writes.filter((write) => write.path.startsWith('/auth/')), []);
  assert.equal(fake.writes.filter((write) => write.path === '/rest/v1/commerces').length > 0, true);
});
