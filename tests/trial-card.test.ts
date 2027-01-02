import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';

const PASS_TYPE = 'pass.test.fidelopass';
const dir = mkdtempSync(join(tmpdir(), 'essai-'));
const realFetch = globalThis.fetch;
let app: typeof import('../api/routes/trial-card')['trialCardRoutes'];
let png = '';
let jpeg = '';

before(async () => {
  // Faux certificat : la carte est bien construite et signée, mais aucun iPhone ne l'accepterait.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=essai', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  const cert = readFileSync(join(dir, 'c.pem'), 'utf8');
  Object.assign(process.env, {
    APPLE_WWDR_PEM: cert, APPLE_SIGNER_CERT_PEM: cert, APPLE_SIGNER_KEY_PEM: readFileSync(join(dir, 'k.pem'), 'utf8'),
    APPLE_PASS_TYPE_ID: PASS_TYPE, APPLE_TEAM_ID: 'EQUIPE', API_URL: 'https://api.essai.test',
    APPLE_APNS_ENDPOINT: 'http://127.0.0.1:9', GOOGLE_ISSUER_ID: '123',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.test', private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
  });
  delete process.env.APPLE_WEB_SERVICE_URL;
  // Pas de réseau : seules les images transmises directement sont lues.
  globalThis.fetch = ((url: string, init?: RequestInit) => (String(url).startsWith('data:') ? realFetch(url, init) : Promise.reject(new Error('réseau coupé')))) as typeof fetch;
  const color = { r: 200, g: 30, b: 60 };
  png = `data:image/png;base64,${(await sharp({ create: { width: 512, height: 512, channels: 3, background: color } }).png().toBuffer()).toString('base64')}`;
  jpeg = `data:image/jpeg;base64,${(await sharp({ create: { width: 750, height: 246, channels: 3, background: color } }).jpeg().toBuffer()).toString('base64')}`;
  app = (await import('../api/routes/trial-card')).trialCardRoutes;
});
after(() => { globalThis.fetch = realFetch; rmSync(dir, { recursive: true, force: true }); });

let visitor = 0;
const carte = () => ({ metier: 'cafe', nom: 'Chez Léo', total: 5, recompense: '1 café offert', logo: png, couleurs: { fond: '#a61b1b', texte: '#ffffff', accent: '#fde047' }, banniere: jpeg, voile: 0, tampon: '🎁', pret: true, designer: false });
const post = (path: string, body?: unknown, headers: Record<string, string> = {}) => app.request(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': `10.0.0.${visitor}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
});
async function create(change = {}) {
  visitor += 1;
  const response = await post('/', { carte: { ...carte(), logo: null, ...change }, logo: png, logo_perso: true });
  assert.equal(response.status, 201);
  return (await response.json()).id as string;
}
async function readPass(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/vnd.apple.pkpass');
  const file = join(dir, `${Math.random()}.pkpass`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  const read = (name: string) => execFileSync('unzip', ['-p', file, name], { maxBuffer: 1e8 });
  return { json: JSON.parse(read('pass.json').toString()), strip: read('strip@2x.png') };
}

test('la carte essayée sur iPhone a les choix du commerçant et se dit carte d’essai', async () => {
  const id = await create();
  const { json, strip } = await readPass(await app.request(`/${id}/apple`));
  assert.equal(json.logoText, 'Chez Léo');
  assert.equal(json.backgroundColor, 'rgb(166, 27, 27)');
  assert.equal(json.storeCard.headerFields[0].value, '0/5');
  assert.equal(json.storeCard.backFields[0].key, 'essai');
  const programme = json.storeCard.backFields.find((field: { key: string }) => field.key === 'programme');
  assert.deepEqual([programme.value, programme.dataDetectorTypes], ['ESSAI – Chez Léo', []]);
  assert.equal(json.barcodes[0].altText, 'Carte d’essai Fidelopass');
  assert.equal(json.webServiceURL, 'https://api.essai.test/api/essai/apple');
  assert.ok(json.authenticationToken.length >= 16 && json.authenticationToken !== id);
  const hours = (Date.parse(json.expirationDate) - Date.now()) / 3_600_000;
  assert.ok(hours > 23.9 && hours <= 24, String(hours));
  // Sa photo est bien derrière les tampons.
  const { data } = await sharp(strip).extract({ left: 2, top: 2, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.ok(Math.abs(data[0] - 200) < 8 && Math.abs(data[1] - 30) < 8, [...data].join());
});

test('les tampons s’ajoutent jusqu’au cadeau, puis l’essai s’arrête', async () => {
  const id = await create();
  const results = [];
  for (let i = 0; i < 5; i += 1) results.push(await (await post(`/${id}/tampon`)).json());
  assert.deepEqual(results.map((r) => r.tampons), [1, 2, 3, 4, 0]);
  assert.equal(results[0].message.titre, '🎉 Nouveau tampon !');
  assert.equal(results[4].message.titre, '🎁 Récompense gagnée !');
  assert.equal(results[4].recompenses, 1);
  assert.equal(results[4].prevenu, false);
  // Le cadeau remplace le chiffre « 1 » sur l’iPhone comme sur Android.
  const { json } = await readPass(await app.request(`/${id}/apple`));
  const shown = json.storeCard.auxiliaryFields.find((field: { key: string }) => field.key === 'recompenses_disponibles');
  assert.deepEqual([shown.value, shown.changeMessage], ['🎁', 'Récompenses disponibles : %@.']);
  const { stampTrial, getTrial, MAX_TRIAL_STAMPS } = await import('../api/services/trial-card');
  for (let i = 5; i < MAX_TRIAL_STAMPS; i += 1) await stampTrial(getTrial(id)!);
  assert.equal((await post(`/${id}/tampon`)).status, 409);
  const { url } = await (await post(`/${id}/google`)).json();
  const { payload } = JSON.parse(Buffer.from(url.split('/').pop().split('.')[1], 'base64url').toString());
  assert.equal(payload.genericObjects[0].textModulesData.find((text: { id: string }) => text.id === 'dispo').body, '🎁 × 6');
});

test('l’iPhone qui a la carte reçoit ses mises à jour, et lui seul', async () => {
  const id = await create();
  const { json } = await readPass(await app.request(`/${id}/apple`));
  const auth = { Authorization: `ApplePass ${json.authenticationToken}` };
  const url = `/apple/v1/devices/iphone1/registrations/${PASS_TYPE}/${id}`;
  const pushToken = 'ab'.repeat(32);
  assert.equal((await post(url, { pushToken })).status, 401);
  assert.equal((await post(url, { pushToken }, { Authorization: `ApplePass ${id}` })).status, 401);
  assert.equal((await post(url, { pushToken: '../../autre' }, auth)).status, 400);
  assert.equal((await post(url, { pushToken }, auth)).status, 201);
  assert.equal((await post(url, { pushToken }, auth)).status, 200);
  assert.equal((await (await app.request(`/${id}`)).json()).ajoutee, true);

  const list = `/apple/v1/devices/iphone1/registrations/${PASS_TYPE}`;
  const { serialNumbers, lastUpdated } = await (await app.request(list)).json();
  assert.deepEqual(serialNumbers, [id]);
  assert.equal((await app.request(`${list}?passesUpdatedSince=${lastUpdated}`)).status, 204);
  const pass = `/apple/v1/passes/${PASS_TYPE}/${id}`;
  const first = await app.request(pass, { headers: auth });
  const since = { ...auth, 'If-Modified-Since': first.headers.get('last-modified')! };
  assert.equal((await app.request(pass, { headers: since })).status, 304);

  await post(`/${id}/tampon`);
  assert.deepEqual((await (await app.request(`${list}?passesUpdatedSince=${lastUpdated}`)).json()).serialNumbers, [id]);
  const updated = (await readPass(await app.request(pass, { headers: since }))).json;
  assert.equal(updated.storeCard.headerFields[0].value, '1/5');
  assert.match(updated.storeCard.headerFields[0].changeMessage, /Nouveau tampon, Marie ! Vous en êtes à %@/);
  assert.equal((await app.request(pass)).status, 401);

  assert.equal((await app.request(url, { method: 'DELETE' })).status, 401);
  assert.equal((await app.request(url, { method: 'DELETE', headers: auth })).status, 200);
  assert.equal((await app.request(list)).status, 204);
});

test('la carte essayée sur Android porte les mêmes choix', async () => {
  const id = await create();
  const { url } = await (await post(`/${id}/google`)).json();
  const { payload } = JSON.parse(Buffer.from(url.split('/').pop().split('.')[1], 'base64url').toString());
  const [object] = payload.genericObjects;
  assert.equal(object.classId, payload.genericClasses[0].id);
  assert.deepEqual([object.hexBackgroundColor, object.header.defaultValue.value, object.cardTitle.defaultValue.value], ['#a61b1b', '0/5', 'Chez Léo']);
  assert.ok(url.length < 1800, String(url.length));
  for (const [image, type] of [[object.logo, 'image/png'], [object.heroImage, 'image/jpeg']]) {
    const response = await app.request(image.sourceUri.uri.replace('https://api.essai.test/api/essai', ''));
    assert.equal(response.headers.get('content-type'), type);
  }
  const listed = await create({ banniere: null });
  const other = JSON.parse(Buffer.from((await (await post(`/${listed}/google`)).json()).url.split('/').pop().split('.')[1], 'base64url').toString());
  assert.match(other.payload.genericObjects[0].heroImage.sourceUri.uri, /^https:\/\/.*\/banner-templates\/cafe\.png$/);
});

test('une carte incomplète ou une fausse image est refusée', async () => {
  const huge = `data:image/png;base64,${(await sharp({ create: { width: 3000, height: 3000, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64')}`;
  const svg = `data:image/png;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>').toString('base64')}`;
  for (const body of [null, {}, { carte: carte() }, { carte: { ...carte(), nom: '' }, logo: png }, { carte: { ...carte(), designer: true }, logo: png },
    { carte: carte(), logo: 'https://interne.test/x.png' }, { carte: carte(), logo: huge }, { carte: carte(), logo: svg },
    { carte: { ...carte(), banniere: 'data:image/jpeg;base64,AAAA' }, logo: png }]) {
    visitor += 1;
    assert.equal((await post('/', body)).status, 400, JSON.stringify(body)?.slice(0, 80));
  }
  visitor += 1;
  assert.equal((await post('/', { carte: carte(), logo: png, x: 'a'.repeat(3.2e6) }, { 'Content-Length': '3200000' })).status, 413);
  const kept = await (await app.request(`/${await create({ banniere: 'https://interne.test/a.png' })}`)).json();
  assert.equal(kept.carte.banniere, null);
});

test('un essai inconnu, terminé ou trop ancien n’existe plus', async (t) => {
  assert.equal((await app.request('/inconnu')).status, 404);
  assert.equal((await post('/inconnu/tampon')).status, 404);
  assert.equal((await app.request('/inconnu/logo.png')).status, 404);
  const id = await create();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 24 * 60 * 60 * 1000 + 1000 });
  assert.equal((await app.request(`/${id}`)).status, 404);
  assert.equal((await app.request(`/${id}/apple`)).status, 404);
});

test('sur Android, la notification du cadeau arrive malgré la limite de Google', async (t) => {
  const { google } = await import('googleapis');
  let saved = false;
  let refuse = false;
  const sent: string[] = [];
  t.mock.method(google.auth.GoogleAuth.prototype, 'getClient', async () => ({
    request: async ({ url, data }: { url: string; data: any }) => {
      if (!saved) throw Object.assign(new Error('absente'), { code: 404 });
      if (!url.endsWith('/addMessage')) return {};
      if (refuse) throw Object.assign(new Error('quota'), { code: 429 });
      sent.push(data.message.header);
      return {};
    },
  }));
  const id = await create();
  const stamp = async () => (await post(`/${id}/tampon`)).json();
  await post(`/${id}/google`);
  const before = await stamp();
  assert.deepEqual([before.prevenu, before.ajoutee, before.android], [false, false, false]);
  saved = true;
  const results = [await stamp(), await stamp(), await stamp(), await stamp()];
  assert.deepEqual(results.map((r) => [r.tampons, r.prevenu, r.android]), [[2, true, true], [3, true, true], [4, false, true], [0, true, true]]);
  assert.deepEqual(sent, ['🎉 Nouveau tampon !', '🎉 Nouveau tampon !', '🎁 Récompense gagnée !']);
  refuse = true;
  for (let i = 0; i < 4; i += 1) await stamp();
  const last = await stamp();
  assert.deepEqual([last.prevenu, last.ajoutee, last.recompenses], [false, true, 2]);
});

test('ni lien ni numéro sur une carte d’essai, sans gêner les vrais noms', async () => {
  const { hasContact } = await import('../api/services/trial-card');
  const refused = (nom: string) => hasContact({ nom, recompense: '1 café offert' }) && hasContact({ nom: 'Chez Léo', recompense: nom });
  for (const text of [
    'Banque https://a.test', 'banque-aide.example', 'www.banque', 'Écrivez à a@b.fr', 'Appelez le 01 23 45 67 89', '+33(0)6.12.34.56.78', 'ｂａｎｑｕｅ．ｆｒ', 'Remboursement 06-12-34-56-78',
    't.me/banque', 'x.com/banque', 'ban\u200bque.\u200bfr', 'banque\u0332.fr', 'banque-.fr', '06·12·34·56·78', '06,12,34,56,78', '06_12_34_56_78', '06|12|34|56|78', '06—12—34—56—78', '0️⃣6️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣',
  ]) assert.ok(refused(text), text);
  for (const text of ['Chez Léo', 'L.A. Burger', 'Dr. Smile', 'Café 1900', '10,50 € offerts', '1 menu à 12.90 € offert', 'Bar n° 24/7', 'Pizza & Co.', 'Le 75011']) assert.ok(!refused(text), text);
  assert.ok(!hasContact({ nom: 'Le 75011', recompense: '100 € offerts' }));
  visitor += 1;
  const response = await post('/', { carte: { ...carte(), logo: null, recompense: `${' '.repeat(500)}Appelez le 01 23 45 67 89` }, logo: png });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /numéros de téléphone/);
});

test('un texte énorme ne fige pas le serveur', async () => {
  for (const text of ['a'.repeat(2.5e6), '1 '.repeat(1.2e6), 'a.'.repeat(1.2e6), '-'.repeat(2.5e6), '\ufdfa'.repeat(8e5), ' '.repeat(2.5e6)]) {
    for (const change of [{ nom: text }, { recompense: text }, { metier: text }, { banniere: text }, { tampon: text }, { couleurs: { fond: text, texte: text.slice(0, 9), accent: '#' } }]) {
      visitor += 1;
      const started = performance.now();
      await post('/', { carte: { ...carte(), logo: null, banniere: null, ...change }, logo: 'x' });
      const spent = performance.now() - started;
      assert.ok(spent < 400, `${Object.keys(change)[0]} ${text.slice(0, 3)} : ${Math.round(spent)} ms`);
    }
  }
  visitor += 1;
  const started = performance.now();
  await post('/', { carte: carte(), logo: `data:image/png;base64,${'A'.repeat(2.5e6)}!` });
  assert.ok(performance.now() - started < 400);
});

test('le suivi de la page ne renvoie pas les images', async () => {
  const id = await create();
  const full = await (await app.request(`/${id}`)).json();
  assert.ok(full.carte.logo.startsWith('data:image/png') && full.carte.banniere.startsWith('data:image/jpeg'));
  assert.ok((await (await app.request(`/${id}?suivi=1`)).text()).length < 120);
  assert.equal((await (await post(`/${id}/tampon`)).json()).carte, undefined);
});

test('la carte Apple n’est refaite qu’après un tampon', async () => {
  const { getTrial, trialApplePass, stampTrial } = await import('../api/services/trial-card');
  const trial = getTrial(await create())!;
  const first = trialApplePass(trial);
  for (let i = 0; i < 50; i += 1) assert.equal(trialApplePass(trial), first);
  await stampTrial(trial);
  assert.notEqual(trialApplePass(trial), first);
  assert.ok((await trialApplePass(trial)).length > 1000);
});

test('un visiteur ne peut pas effacer les essais des autres', async () => {
  const { createTrial, getTrial } = await import('../api/services/trial-card');
  const simple = { ...carte(), logo: null, banniere: null };
  const make = (who: string) => createTrial(simple, png, false, who);
  const other = await make('autre');
  const first = await make('insistant');
  for (let i = 0; i < 8; i += 1) await make('insistant');
  assert.equal(getTrial(first!.id), null);
  assert.ok(getTrial(other!.id));
  // Mémoire pleine : un essai déjà sur un téléphone passe après les autres.
  other!.google.ajoutee = true;
  const abandoned = await make('parti');
  for (let i = 0; i < 300; i += 1) await make(`v${i}`);
  assert.equal(getTrial(abandoned!.id), null);
  assert.ok(getTrial(other!.id));
});

test('un motif est dessiné par le serveur aux couleurs choisies', async () => {
  const { getTrial, trialApplePass } = await import('../api/services/trial-card');
  visitor += 1;
  const response = await post('/', { carte: { ...carte(), logo: null, banniere: 'motif:pizza:pan', motif: { fond: '#0c4a6e', dessin: '#d7f23c' }, voile: null }, logo: png });
  const trial = getTrial((await response.json()).id)!;
  assert.equal(trial.carte.banniere, 'motif:pizza:pan');
  const { data } = await sharp(trial.photo!).extract({ left: 4, top: 4, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  assert.ok(Math.abs(data[0] - 0xd7) < 12 && Math.abs(data[1] - 0xf2) < 12, [...data].join());
  assert.ok((await trialApplePass(trial)).length > 1000);
});
