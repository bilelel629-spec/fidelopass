import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Hono } from 'hono';
import { fakeSupabase, json } from './fake-supabase';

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
};

let app: Hono;
let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let mails: any[] = [];
let mailDown = false;
const realFetch = globalThis.fetch;

before(async () => {
  fake = await fakeSupabase(tables, [owner, other].map((id) => ({ id, email: `${id}@example.test`, email_confirmed_at: confirmed })), { owner, other });
  fake.persist = true;
  process.env.BREVO_API_KEY = 'fixture';
  // Aucun courriel réel pendant ces tests.
  globalThis.fetch = (async (input: any, init: any) => {
    if (!String(input?.url ?? input).startsWith('https://api.brevo.com/')) return realFetch(input, init);
    if (mailDown) throw new Error('panne');
    mails.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messageId: 'm' }), { status: 201 });
  }) as typeof fetch;
  const { assistantCardRoutes } = await import('../api/routes/assistant-card');
  app = new Hono().route('/assistant-card', assistantCardRoutes) as Hono;
});
after(() => { globalThis.fetch = realFetch; fake.close(); });
beforeEach(() => { mails = []; mailDown = false; tables.assistant_card_briefs = [{ ...brief }]; });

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
