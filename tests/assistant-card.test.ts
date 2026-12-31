import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import { fakeSupabase, json } from './fake-supabase';

const admin = '00000000-0000-4000-8000-000000000009';
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const confirmed = '2026-01-01T00:00:00Z';
const brief = { id: 'brief', commerce_id: 'shop', point_vente_id: 'pv', status: 'ready_for_review', business_name: 'Café Léo', notes: 'Pas de rouge' };
const tables: Record<string, any[]> = {
  commerces: [
    { id: 'shop', user_id: owner, nom: 'Café Léo', email: 'leo@example.test', onboarding_purchased: true },
    { id: 'shop-2', user_id: other, nom: 'Sans demande', onboarding_purchased: true },
  ],
  points_vente: [
    { id: 'pv', commerce_id: 'shop', nom: 'Café Léo', principal: true, actif: true },
    { id: 'pv-2', commerce_id: 'shop-2', nom: 'Sans demande', principal: true, actif: true },
  ],
  assistant_card_briefs: [{ ...brief }],
  cartes: [],
};

let app: Hono;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let mails: any[] = [];
let mailDown = false;
const realFetch = globalThis.fetch;

before(async () => {
  fake = await fakeSupabase(tables, [owner, other, admin].map((id) => ({ id, email: `${id}@example.test`, email_confirmed_at: confirmed })), { owner, other, admin });
  fake.persist = true;
  process.env.BREVO_API_KEY = 'fixture';
  process.env.ADMIN_EMAILS = `${admin}@example.test`;
  // Aucun courriel réel pendant ces tests.
  globalThis.fetch = (async (input: any, init: any) => {
    if (!String(input?.url ?? input).startsWith('https://api.brevo.com/')) return realFetch(input, init);
    if (mailDown) throw new Error('panne');
    mails.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messageId: 'm' }), { status: 201 });
  }) as typeof fetch;
  const { assistantCardRoutes } = await import('../api/routes/assistant-card');
  const { adminRoutes } = await import('../api/routes/admin');
  app = new Hono().route('/assistant-card', assistantCardRoutes).route('/admin', adminRoutes) as Hono;
});
after(() => { globalThis.fetch = realFetch; fake.close(); });
beforeEach(() => { mails = []; mailDown = false; tables.assistant_card_briefs = [{ ...brief }]; tables.cartes = [{ id: 'carte', commerce_id: 'shop', point_vente_id: 'pv' }]; });

const decide = (body: unknown, token = 'owner') => app.request('/assistant-card/brief/decision',
  { ...json(body, { Authorization: `Bearer ${token}` }), method: 'PATCH' });

test('une demande de modification prévient l’équipe et garde les premières consignes', async () => {
  assert.equal((await decide({ decision: 'changes_requested', notes: 'Logo plus grand' })).status, 200);
  const saved = tables.assistant_card_briefs[0];
  assert.equal(saved.status, 'changes_requested');
  assert.equal(saved.notes, 'Modification demandée : Logo plus grand\n\nPas de rouge');
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /^Modification demandée — Café Léo/);
  assert.match(mails[0].textContent, /Logo plus grand/);
});

test('une validation prévient l’équipe sans effacer les consignes', async () => {
  assert.equal((await decide({ decision: 'approved', notes: '' })).status, 200);
  assert.equal(tables.assistant_card_briefs[0].status, 'approved');
  assert.equal(tables.assistant_card_briefs[0].notes, 'Pas de rouge');
  assert.match(mails[0].subject, /^Carte validée/);
});

test('les consignes restent dans la taille acceptée par le formulaire', async () => {
  tables.assistant_card_briefs[0].notes = 'a'.repeat(1500);
  await decide({ decision: 'changes_requested', notes: 'b'.repeat(1000) });
  assert.equal(tables.assistant_card_briefs[0].notes.length, 1500);
  assert.match(tables.assistant_card_briefs[0].notes, /^Modification demandée : b{1000}/);
});

test('une panne de courriel ne perd pas la réponse du commerçant', async () => {
  mailDown = true;
  assert.equal((await decide({ decision: 'approved' })).status, 200);
  assert.equal(tables.assistant_card_briefs[0].status, 'approved');
});

test('un commerce sans demande ne modifie rien', async () => {
  assert.equal((await decide({ decision: 'approved' }, 'other')).status, 404);
  assert.equal((await decide({ decision: 'approved' }, 'inconnu')).status, 401);
  assert.deepEqual([tables.assistant_card_briefs[0].status, mails.length], ['ready_for_review', 0]);
});

const submit = () => app.request('/assistant-card/brief',
  json({ business_name: 'Café Léo', notes: 'Précision' }, { Authorization: 'Bearer owner' }));

test('compléter une demande garde son avancement et prévient l’équipe', async () => {
  // Le vrai serveur fusionne la ligne ; ici on regarde seulement ce qui est envoyé à la base.
  assert.equal((await submit()).status, 200);
  const sent = fake.writes.at(-1)!;
  assert.equal(sent.path, '/rest/v1/assistant_card_briefs');
  assert.equal('status' in [sent.body].flat()[0], false);
  assert.match(mails[0].subject, /^Demande complétée/);
});

test('une première demande est bien marquée comme reçue', async () => {
  tables.assistant_card_briefs = [];
  assert.equal((await submit()).status, 200);
  assert.equal([fake.writes.at(-1)!.body].flat()[0].status, 'brief_received');
  assert.match(mails[0].subject, /^Nouveau brief design/);
});

const setStatus = (status: string, token = 'admin') => app.request('/admin/assistant-card/briefs/brief',
  { ...json({ status }, { Authorization: `Bearer ${token}` }), method: 'PATCH' });
const merchantMails = () => mails.filter((mail) => mail.tags.includes('card-ready'));

test('une carte prête prévient le commerçant une seule fois', async () => {
  tables.assistant_card_briefs[0].status = 'in_progress';
  const first = await setStatus('ready_for_review');
  assert.deepEqual([first.status, (await first.json()).merchant_email_sent], [200, true]);
  assert.equal((await setStatus('ready_for_review')).status, 200);
  assert.equal(merchantMails().length, 1);
  assert.deepEqual(merchantMails()[0].to, [{ email: 'leo@example.test', name: 'Café Léo' }]);
  assert.match(merchantMails()[0].htmlContent, /\/dashboard\/assistant-carte"/);
});

test('sans carte créée, la demande n’est pas marquée prête et rien ne part', async () => {
  tables.assistant_card_briefs[0].status = 'in_progress';
  tables.cartes = [];
  assert.equal((await setStatus('ready_for_review')).status, 409);
  assert.deepEqual([tables.assistant_card_briefs[0].status, mails.length], ['in_progress', 0]);
});

test('les autres étapes n’envoient rien au commerçant, et seul un administrateur les change', async () => {
  assert.equal((await setStatus('in_progress')).status, 200);
  assert.equal((await setStatus('ready_for_review', 'owner')).status, 403);
  assert.deepEqual([tables.assistant_card_briefs[0].status, mails.length], ['in_progress', 0]);
});

test('une panne de courriel est signalée à l’administrateur', async () => {
  tables.assistant_card_briefs[0].status = 'in_progress';
  mailDown = true;
  const response = await setStatus('ready_for_review');
  assert.deepEqual([response.status, (await response.json()).merchant_email_sent], [200, false]);
  assert.equal(tables.assistant_card_briefs[0].status, 'ready_for_review');
});
