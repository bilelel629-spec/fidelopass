import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { Hono } from 'hono';

// Base simulée : formats de cartes, périmètre et réponses de l'API. Le crédit lui-même
// est vérifié sur une vraie base par connect-db.test.ts.
test('Connect reads every card format and stays inside its shop', async (t) => {
  const id = '00000000-0000-4000-8000-000000000001';
  const token = 'connect-terminal-fixture';
  const commerce = 'commerce-fixture';
  const point = 'point-fixture';
  const lookups: string[] = [];
  const applied: Array<Record<string, unknown>> = [];
  let notified = 0;
  const answers: Array<Record<string, unknown>> = [];
  let revoked = false;
  let activePoint = true;
  let cardType = 'tampons';
  let billingStatus = 'active';
  let ownerEmail = 'commercant@example.test';
  const owner = '00000000-0000-4000-8000-0000000000aa';

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    let raw = '';
    for await (const chunk of request) raw += chunk;
    let body: unknown = [];
    if (url.pathname === '/rest/v1/rpc/connect_apply') {
      applied.push(JSON.parse(raw));
      body = answers.shift() ?? { status: 'ok', tampons_actuels: 4, recompenses_obtenues: 0, rewards_earned: 0, replayed: false };
    } else if (url.pathname === '/rest/v1/web_push_subscriptions') {
      notified += 1;
    } else if (url.pathname === '/rest/v1/connect_terminals') {
      if (request.method === 'PATCH') {
        response.writeHead(204).end();
        return;
      }
      if (url.searchParams.get('token_hash') === `eq.${createHash('sha256').update(token).digest('hex')}`) {
        body = [{ id: 'terminal-fixture', commerce_id: commerce, point_vente_id: point, nom: 'Caisse', revoked_at: revoked ? '2026-01-01' : null }];
      }
    } else if (url.pathname === '/rest/v1/commerces') {
      body = [{ id: commerce, user_id: owner, nom: 'Boucherie', actif: true, billing_status: billingStatus }];
    } else if (url.pathname === `/auth/v1/admin/users/${owner}`) {
      body = { id: owner, email: ownerEmail };
    } else if (url.pathname === '/rest/v1/points_vente') {
      body = [{ id: point, nom: 'Centre', actif: activePoint }];
    } else if (url.pathname === '/rest/v1/clients') {
      const field = url.searchParams.has('id') ? 'id' : 'wallet_code';
      const value = url.searchParams.get(field)?.slice(3) ?? '';
      lookups.push(`${field}:${value}`);
      if (['FID-DEADBEEF', id, '00001234', 'FID-CAFEBABE', 'FID-ABCDEFAB'].includes(value)) {
        body = [{
          id,
          nom: 'Nadia',
          email: 'private@example.test',
          telephone: '0600000000',
          commerce_id: value === 'FID-CAFEBABE' ? 'other-commerce' : commerce,
          point_vente_id: value === 'FID-ABCDEFAB' ? 'other-point' : point,
          points_actuels: 0,
          tampons_actuels: 3,
          recompenses_obtenues: 0,
          cartes: { type: cardType, tampons_total: 10, points_recompense: 100, recompense_description: 'Café offert' },
        }];
      }
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  process.env.PUBLIC_SUPABASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.PUBLIC_SUPABASE_ANON_KEY = 'test-fixture';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-fixture';
  process.env.ADMIN_EMAILS = 'admin@example.test';
  const { connectRoutes } = await import('../api/routes/connect');
  const app = new Hono().route('/api/connect', connectRoutes);

  const scan = (code: string, options: { mode?: string; token?: string; requestId?: string } = {}) =>
    app.request('/api/connect/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-connect-token': options.token ?? token },
      body: JSON.stringify({ code, mode: options.mode ?? 'inspect', request_id: options.requestId ?? randomUUID() }),
    });

  // « Se connecter » : renvoi vers le site seulement, avec des valeurs vérifiées
  const open = async (query: string) => (await app.request(`/api/connect/open?${query}`)).headers.get('location');
  const page = 'https://www.fidelopass.com/dashboard/connect';
  const state = 'A'.repeat(32);
  assert.equal(await open(`port=50123&state=${state}`), `${page}?port=50123&state=${state}`);
  assert.equal(await open('associe=1'), `${page}?associe=1`);
  for (const refused of ['', 'port=80&state=' + state, 'port=50123', 'port=50123&state=%3Cscript%3E', 'associe=https://example.test']) {
    assert.equal(await open(refused), page);
  }

  // Tous les formats de cartes déjà distribués
  for (const code of ['FID-DEADBEEF', id, 'https://example.test/legacy?wallet_code=FID-DEADBEEF',
    'https://example.test/legacy?client_id=00001234', '00001234']) {
    const result = await scan(code);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), {
      success: true,
      data: {
        status: 'card',
        client: { nom: 'Nadia', type: 'tampons', solde: 3, objectif: 10, recompenses: 0, recompense: 'Café offert' },
      },
    });
  }
  assert.deepEqual(lookups, [
    'wallet_code:FID-DEADBEEF', `id:${id}`, 'wallet_code:FID-DEADBEEF', 'wallet_code:00001234', 'wallet_code:00001234',
  ]);
  assert.equal(applied.length, 0, 'une consultation n’écrit rien');

  // Refus
  assert.equal((await scan('FID-DEADBEEF', { token: '' })).status, 401);
  assert.equal((await scan('FID-DEADBEEF', { token: 'wrong-token' })).status, 401);
  assert.equal((await scan('FID-CAFEBABE', { mode: 'stamp' })).status, 403);
  assert.equal((await scan('FID-ABCDEFAB', { mode: 'stamp' })).status, 403);
  assert.equal((await scan('3017620422003', { mode: 'stamp' })).status, 404, 'code produit');
  assert.equal((await scan(' ')).status, 400);
  assert.equal((await scan('FID-DEADBEEF', { requestId: 'not-a-uuid' })).status, 400);
  assert.equal((await scan('x'.repeat(2049))).status, 400);
  assert.equal((await scan('x'.repeat(17_000))).status, 413);
  assert.equal(applied.length, 0, 'un refus n’écrit rien');

  // Passage, avec le calcul commun de la plateforme
  const requestId = randomUUID();
  const stamped = await scan('FID-DEADBEEF', { mode: 'stamp', requestId });
  assert.equal(stamped.status, 200);
  assert.equal((await stamped.json()).data.client.solde, 4);
  assert.deepEqual(applied.pop(), {
    p_terminal_id: 'terminal-fixture', p_request_id: requestId, p_client_id: id, p_kind: 'stamp',
    p_expected_tampons: 3, p_expected_rewards: 0, p_new_tampons: 4, p_new_rewards: 0, p_score_before: 3, p_score_after: 4,
  });

  // Solde modifié entre-temps : nouvel essai avec le même identifiant de scan
  answers.push({ status: 'conflict' });
  assert.equal((await scan('FID-DEADBEEF', { mode: 'stamp', requestId })).status, 200);
  assert.deepEqual(applied.map((call) => call.p_request_id), [requestId, requestId]);
  answers.push({ status: 'conflict' }, { status: 'conflict' }, { status: 'conflict' });
  assert.equal((await scan('FID-DEADBEEF', { mode: 'stamp' })).status, 409);

  answers.push({ status: 'duplicate' });
  assert.equal((await (await scan('FID-DEADBEEF', { mode: 'stamp' })).json()).data.status, 'duplicate');
  answers.push({ status: 'no_reward' });
  assert.equal((await (await scan('FID-DEADBEEF', { mode: 'redeem' })).json()).code, 'NO_REWARD_AVAILABLE');
  answers.push({ status: 'ok', tampons_actuels: 4, recompenses_obtenues: 0, rewards_earned: 0, replayed: true });
  assert.equal((await scan('FID-DEADBEEF', { mode: 'stamp' })).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(notified, 2, 'le client est prévenu une fois par passage enregistré, jamais pour un renvoi ou un refus');

  cardType = 'points';
  applied.length = 0;
  assert.equal((await (await scan('FID-DEADBEEF', { mode: 'stamp' })).json()).code, 'POINTS_PROGRAM');
  assert.equal(applied.length, 0);

  // Sans abonnement : refusé, sauf pour le commerce d'un administrateur
  billingStatus = 'canceled';
  assert.equal((await scan('FID-DEADBEEF')).status, 402);
  ownerEmail = 'Admin@example.test';
  assert.equal((await scan('FID-DEADBEEF')).status, 200);
  billingStatus = 'active';

  activePoint = false;
  assert.equal((await scan('FID-DEADBEEF')).status, 403);
  activePoint = true;
  revoked = true;
  assert.equal((await scan('FID-DEADBEEF')).status, 401);

  // Frein aux essais de codes d'association
  const statuses: number[] = [];
  for (let index = 0; index < 12; index += 1) {
    statuses.push((await app.request('/api/connect/claim', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'court', nom: 'Caisse' }),
    })).status);
  }
  assert.deepEqual([statuses[0], statuses[9], statuses[10]], [400, 400, 429]);
});
