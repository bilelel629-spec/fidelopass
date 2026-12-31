import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { MAX_EXPORT_BYTES, WEB_BRIDGE, decodeBase64, locationResultScript, parseExport, parseLocationRequest, scanScript } from '../src/bridge.ts';

test('le tableau de bord peut lire son abonnement sans ouvrir de parcours payant', async () => {
  const dom = new JSDOM('', { url: 'https://www.fidelopass.com/dashboard/parametres', runScripts: 'outside-only' });
  const requests: string[] = [];
  Object.assign(dom.window, {
    ReactNativeWebView: { postMessage() {} },
    fetch: async (url: string) => { requests.push(url); },
  });
  dom.window.eval(WEB_BRIDGE);
  for (const path of ['/api/checkout/create-session', '/api/checkout/create-portal-session', '/api/billing/portal', '/api/billing/change-plan', '/api/billing/reactivate']) {
    await assert.rejects(dom.window.fetch('https://api.fidelopass.com' + path, { method: 'POST' }), /indisponible/);
  }
  await dom.window.fetch('https://api.fidelopass.com/api/billing/status');
  assert.deepEqual(requests, ['https://api.fidelopass.com/api/billing/status']);
  dom.window.close();
});

test('les exports binaires gardent leurs octets, leur nom et leur type', () => {
  for (const length of [1, 2, 3, 257, 2048]) {
    const bytes = randomBytes(length);
    assert.deepEqual(Buffer.from(decodeBase64(bytes.toString('base64'))), bytes);
  }
  assert.deepEqual(parseExport({ type: 'export', name: '../../clients.csv', mime: 'text/csv', base64: 'YWJj' }), {
    type: 'export', name: 'clients.csv', mime: 'text/csv', base64: 'YWJj',
  });
  for (const bad of [null, {}, { type: 'export', name: '..', mime: 'text/csv', base64: 'YWJj' },
    { type: 'export', name: 'x.html', mime: 'text/html', base64: 'YWJj' },
    { type: 'export', name: 'x.pdf', mime: 'application/pdf', base64: '<script>' },
    { type: 'export', name: 'x.csv', mime: 'text/csv', base64: Buffer.alloc(MAX_EXPORT_BYTES + 1).toString('base64') }]) assert.equal(parseExport(bad), null);
});

test('le pont ne s’installe jamais sur une page externe, même Stripe', () => {
  for (const origin of ['https://checkout.stripe.com', 'https://evil.test', 'http://www.fidelopass.com']) {
    const dom = new JSDOM('', { url: origin, runScripts: 'outside-only' });
    dom.window.eval(WEB_BRIDGE);
    assert.equal('__fidelopassNative' in dom.window, false);
    dom.window.close();
  }
});

test('le scan attend le gestionnaire de recherche et ne transmet le code qu’une fois', async () => {
  const dom = new JSDOM('', { url: 'https://www.fidelopass.com/dashboard/scan', runScripts: 'outside-only' });
  const lookups: string[] = [];
  const acknowledged = new Promise((resolve) => {
    Object.assign(dom.window, { ReactNativeWebView: { postMessage: (data: string) => resolve(JSON.parse(data)) } });
  });
  try {
    dom.window.eval(scanScript('FID-ABC12345', 1));
    dom.window.addEventListener('fidelopass:scan', (event) => {
      event.preventDefault();
      lookups.push((event as CustomEvent<string>).detail);
    });
    assert.deepEqual(await acknowledged, { type: 'scan-delivery', id: 1, accepted: true });
    dom.window.eval(scanScript('FID-ABC12345', 1));
    dom.reconfigure({ url: 'https://evil.test/dashboard/scan' });
    dom.window.eval(scanScript('FID-NOTTRUSTED', 2));
    assert.deepEqual(lookups, ['FID-ABC12345']);
  } finally { dom.window.close(); }
});

test('les PDF jsPDF détachés passent au partage natif sans doublon', async () => {
  const dom = new JSDOM('<body></body>', { url: 'https://www.fidelopass.com/dashboard/carte', runScripts: 'outside-only' });
  const messages: unknown[] = [];
  const window = dom.window as typeof dom.window & { ReactNativeWebView: { postMessage: (value: string) => void }; fetch: typeof fetch };
  window.ReactNativeWebView = { postMessage: (value) => messages.push(JSON.parse(value)) };
  // Blob/FileReader run in the same browser realm, just like WKWebView/Android WebView.
  window.fetch = async () => ({ ok: true, blob: async () => new window.Blob(['PDF bytes'], { type: 'application/pdf' }) }) as unknown as Response;
  window.eval(WEB_BRIDGE);
  window.eval(WEB_BRIDGE); // Idempotence matters: Android injects again after load.
  const anchor = window.document.createElement('a');
  anchor.href = 'blob:https://www.fidelopass.com/fixture';
  anchor.download = 'affiche.pdf';
  anchor.dispatchEvent(new window.MouseEvent('click'));
  await new Promise((resolve) => setTimeout(resolve, 30));
  const exported = messages.filter((value) => (value as { type: string }).type === 'export');
  assert.equal(exported.length, 1);
  assert.deepEqual(parseExport(exported[0]), { type: 'export', name: 'affiche.pdf', mime: 'application/pdf', base64: Buffer.from('PDF bytes').toString('base64') });
  dom.window.close();
});

for (const [mime, name, bytes] of [['text/csv', 'clients.csv', 'nom,points\nTest,2'], ['image/png', 'qr.png', 'PNG fixture']]) {
  test(`le téléchargement ${mime} utilise le partage natif`, async () => {
    const dom = new JSDOM('<a download="export">Télécharger</a>', { url: 'https://www.fidelopass.com/dashboard/clients', runScripts: 'outside-only' });
    const messages: unknown[] = [];
    Object.assign(dom.window, {
      ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
      fetch: async () => ({ ok: true, blob: async () => new dom.window.Blob([bytes], { type: mime }) }),
    });
    dom.window.eval(WEB_BRIDGE);
    const anchor = dom.window.document.querySelector('a')!;
    anchor.href = 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
    anchor.download = name;
    if (mime === 'text/csv') anchor.click();
    else dom.window.EventTarget.prototype.dispatchEvent.call(anchor, new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const exported = messages.find((value) => (value as { type: string }).type === 'export');
    assert.deepEqual(parseExport(exported), { type: 'export', name, mime, base64: Buffer.from(bytes).toString('base64') });
    dom.window.close();
  });
}

test('un téléchargement distant non autorisé ne transmet aucun fichier', async () => {
  const dom = new JSDOM('<a href="https://evil.test/file" download="clients.csv">Export</a>', { url: 'https://www.fidelopass.com/dashboard/clients', runScripts: 'outside-only' });
  const messages: { type: string }[] = [];
  Object.assign(dom.window, { ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) }, fetch: () => { throw new Error('Ne doit pas être appelé'); } });
  dom.window.eval(WEB_BRIDGE);
  dom.window.document.querySelector('a')!.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(messages.some((item) => item.type === 'error'));
  assert.equal(messages.some((item) => item.type === 'export'), false);
  dom.window.close();
});

test('la localisation valide les requêtes avant toute permission native', () => {
  const valid = { type: 'location', id: 'fixture-123', highAccuracy: false, maximumAge: 60000 };
  assert.deepEqual(parseLocationRequest(valid), valid);
  for (const value of [null, {}, { ...valid, id: '<script>' }, { ...valid, maximumAge: Infinity }, { ...valid, maximumAge: -1 }, { ...valid, maximumAge: 300001 }, { ...valid, highAccuracy: 'true' }]) assert.equal(parseLocationRequest(value), null);
});

test('la position revient au demandeur uniquement après son action et sur la même page', () => {
  const url = 'https://www.fidelopass.com/dashboard/parametres';
  const dom = new JSDOM('', { url, runScripts: 'outside-only' });
  const messages: unknown[] = [];
  Object.assign(dom.window, { ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) } });
  dom.window.eval(WEB_BRIDGE);
  assert.equal(messages.some((item) => (item as { type: string }).type === 'location'), false);
  const successes: GeolocationPosition[] = [];
  dom.window.navigator.geolocation.getCurrentPosition((position) => successes.push(position), undefined, { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 });
  const request = parseLocationRequest(messages.find((item) => (item as { type: string }).type === 'location'))!;
  assert.ok(request);
  dom.window.eval(locationResultScript(url, request.id, { granted: true }));
  assert.equal(successes.length, 0);
  const position = { coords: { latitude: 48, longitude: 2, accuracy: 100 }, timestamp: 1000 };
  dom.reconfigure({ url: 'https://www.fidelopass.com/dashboard/clients' });
  dom.window.eval(locationResultScript(url, request.id, { position }));
  assert.equal(successes.length, 0);
  dom.reconfigure({ url });
  dom.window.eval(locationResultScript(url, request.id, { position }));
  assert.equal(successes[0].coords.latitude, 48);
  assert.equal(successes.length, 1);
  dom.window.close();
});

test('un refus de localisation appelle une seule fois le callback d’erreur', () => {
  const url = 'https://www.fidelopass.com/dashboard/parametres';
  const dom = new JSDOM('', { url, runScripts: 'outside-only' });
  const messages: unknown[] = [];
  Object.assign(dom.window, { ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) } });
  dom.window.eval(WEB_BRIDGE);
  const errors: number[] = [];
  dom.window.navigator.geolocation.getCurrentPosition(() => assert.fail('Aucune position ne doit être renvoyée'), (error) => errors.push(error.code));
  const request = parseLocationRequest(messages.find((item) => (item as { type: string }).type === 'location'))!;
  const script = locationResultScript(url, request.id, { error: { code: 1, message: 'Refusé' } });
  dom.window.eval(script);
  dom.window.eval(script);
  assert.deepEqual(errors, [1]);
  dom.window.close();
});
