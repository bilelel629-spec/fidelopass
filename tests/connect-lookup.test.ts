import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Hono } from 'hono';

test('Connect resolves issued and legacy card codes with existing scanner scope', async (t) => {
  const id = '00000000-0000-4000-8000-000000000001';
  const token = 'prototype-scanner-fixture';
  const commerce = 'commerce-fixture';
  const point = 'point-fixture';
  const receivedLookups: string[] = [];
  let activeScanner = true;
  let activePoint = true;

  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    let body: object[] = [];
    if (url.pathname === '/rest/v1/scanner_devices') {
      if (request.method === 'PATCH') {
        response.writeHead(204).end();
        return;
      }
      if (activeScanner && url.searchParams.get('scanner_token') === `eq.${token}`) {
        body = [{ id: 'scanner-fixture', scanner_token: token, commerce_id: commerce, point_vente_id: point }];
      }
    } else if (url.pathname === '/rest/v1/commerces') {
      body = [{ id: commerce, actif: true, billing_status: 'active' }];
    } else if (url.pathname === '/rest/v1/points_vente') {
      body = [{ id: point, actif: activePoint }];
    } else if (url.pathname === '/rest/v1/clients') {
      const field = url.searchParams.has('id') ? 'id' : 'wallet_code';
      const value = url.searchParams.get(field)?.slice(3) ?? '';
      receivedLookups.push(`${field}:${value}`);
      if (['FID-DEADBEEF', id, '00001234', 'FID-CAFEBABE', 'FID-ABCDEFAB'].includes(value)) {
        body = [{
          id,
          commerce_id: value === 'FID-CAFEBABE' ? 'other-commerce' : commerce,
          point_vente_id: value === 'FID-ABCDEFAB' ? 'other-point' : point,
          email: 'private@example.test',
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
  const { scannersRoutes } = await import('../api/routes/scanners');
  const app = new Hono().route('/api/scanners', scannersRoutes);

  const lookup = (code: string, sendHeader = true) => app.request('/api/scanners/connect/lookup', {
    method: 'POST',
    headers: sendHeader ? { 'x-scanner-token': token, 'Content-Type': 'application/json' } : {},
    body: JSON.stringify({ code }),
  });

  for (const code of ['FID-DEADBEEF', id, 'https://example.test/legacy?wallet_code=FID-DEADBEEF',
    'https://example.test/legacy?client_id=00001234', '00001234']) {
    const result = await lookup(code);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { success: true });
  }
  assert.deepEqual(receivedLookups, [
    'wallet_code:FID-DEADBEEF', `id:${id}`, 'wallet_code:FID-DEADBEEF',
    'wallet_code:00001234', 'wallet_code:00001234',
  ]);
  assert.equal((await lookup('FID-DEADBEEF', false)).status, 401);
  assert.equal((await lookup('FID-CAFEBABE')).status, 403);
  assert.equal((await lookup('FID-ABCDEFAB')).status, 403);
  assert.equal((await lookup('FID-FFFFFFFF')).status, 404);
  assert.equal((await lookup(' ')).status, 400);
  assert.equal((await lookup('x'.repeat(2049))).status, 400);
  assert.equal((await lookup('x'.repeat(17_000))).status, 413);
  activePoint = false;
  assert.equal((await lookup('FID-DEADBEEF')).status, 403);
  activeScanner = false;
  assert.equal((await lookup('FID-DEADBEEF')).status, 401);
});
