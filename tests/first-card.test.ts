import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { carteSchema } from '../api/routes/cartes';
import sharp from 'sharp';
import { MOTIF_IDS, MOTIF_THEMES, THEME_FOR_METIER } from '../src/lib/card-motifs';
import { BANNERS, CARD_PRESETS, COLOR_CHOICES, colorsFrom, contrast, logoPalettes, mainColors } from '../src/lib/card-presets';
import { EMPTY_FIRST_CARD, NO_BANNER, STAMP_CHOICES, STAMP_SYMBOLS, designOf, withMetier, cardPreviewHtml, firstCardPayload, initials, motifFromUrl, motifOf, parseFirstCard, previewOf, readableOn, type FirstCard } from '../src/lib/first-card';

const base: FirstCard = { ...EMPTY_FIRST_CARD, metier: 'restaurant', nom: 'Chez Léo', total: 8, recompense: '1 dessert offert', logo: null, pret: true, designer: false };
const stored = (carte: unknown, date = Date.now()) => JSON.stringify({ date, carte });
test('chaque modèle donne une carte acceptée par le serveur', () => {
  for (const preset of CARD_PRESETS) {
    const payload = firstCardPayload({ ...base, metier: preset.id, total: preset.total, recompense: preset.reward }, 'https://www.fidelopass.com', 'https://img.test/logo.png');
    const parsed = carteSchema.safeParse(payload);
    assert.ok(parsed.success, `${preset.id} : ${parsed.success ? '' : parsed.error.message}`);
    assert.equal(parsed.data.strip_url, `https://www.fidelopass.com${preset.banner}`);
    assert.ok(existsSync(`public${preset.banner}`), preset.banner);
    assert.ok(STAMP_CHOICES.includes(preset.total), preset.id);
  }
});

test('les textes de chaque modèle se lisent bien', () => {
  for (const { id, fond, texte, accent } of CARD_PRESETS) {
    assert.ok(contrast(fond, texte) >= 7, `${id} texte ${contrast(fond, texte).toFixed(1)}`);
    assert.ok(contrast(fond, accent) >= 3, `${id} intitulés ${contrast(fond, accent).toFixed(1)}`);
    assert.ok(contrast(accent, readableOn(accent)) >= 3, `${id} initiales`);
  }
});

test('la description suit le cadeau choisi', () => {
  assert.equal(firstCardPayload({ ...base, total: 5, recompense: 'Un café' }, 'https://x.test', null).description, '5 passages = Un café');
});

test('une carte incomplète, abîmée ou trop vieille n’est jamais créée', () => {
  assert.equal(parseFirstCard(stored(base))?.pret, true);
  assert.equal(parseFirstCard(stored({ ...base, nom: ' ' }))?.pret, false);
  assert.equal(parseFirstCard(stored({ ...base, recompense: '' }))?.pret, false);
  assert.equal(parseFirstCard(stored({ ...base, recompense: '', designer: true }))?.pret, true);
  assert.equal(parseFirstCard(stored(base, Date.now() - 31 * 24 * 3600 * 1000)), null);
  for (const raw of [null, '', '{', '[]', '{"date":1}']) assert.equal(parseFirstCard(raw), null);
  assert.equal(parseFirstCard(stored({ ...base, logo: 'javascript:alert(1)' }))?.logo, null);
  assert.equal(parseFirstCard(stored({ ...base, total: 999 }))?.total, 8);
});

test('un nom contenant du code reste du texte', () => {
  const html = cardPreviewHtml(previewOf({ ...base, nom: '<img src=x onerror=alert(1)>', recompense: '"><script>' }));
  assert.ok(!/<img|<script/.test(html));
});

test('les initiales remplacent un logo absent', () => {
  assert.deepEqual(['Chez Léo', 'Café', 'L’Atelier', '  ', '🍕 Pizza Roma'].map(initials), ['CL', 'CA', 'LA', '★', 'PR']);
});

test('chaque couleur et chaque image proposées restent lisibles', () => {
  const colors = [
    ...COLOR_CHOICES,
    ...BANNERS.map(({ src }) => designOf({ ...base, banniere: src })),
    ...['#000000', '#ffffff', '#808080', '#777777', '#ff0000', '#00ff00', '#ffff00', '#e94560', '#5f68a7'].map(colorsFrom),
  ];
  for (const { fond, texte, accent } of colors) {
    assert.ok(contrast(fond, texte) >= 4.4, `${fond} texte ${contrast(fond, texte).toFixed(1)}`);
    assert.ok(contrast(fond, accent) >= 3, `${fond} intitulés ${contrast(fond, accent).toFixed(1)}`);
  }
  for (const { src } of BANNERS) assert.ok(existsSync(`public${src}`), src);
  assert.equal(new Set(BANNERS.map(({ src }) => src)).size, BANNERS.length);
});

test('les choix du commerçant arrivent sur la vraie carte', () => {
  const couleurs = { fond: '#a61b1b', texte: '#ffffff', accent: '#fde047' };
  const payload = (change: Partial<FirstCard>) => {
    const carte = parseFirstCard(stored({ ...base, ...change }))!;
    const parsed = carteSchema.safeParse(firstCardPayload(carte, 'https://x.test', null, 'https://img.test/photo.jpg'));
    assert.ok(parsed.success);
    return parsed.data;
  };
  const listed = payload({ couleurs, banniere: '/banner-templates/template-19.png', tampon: STAMP_SYMBOLS[1] });
  assert.deepEqual([listed.couleur_fond, listed.couleur_accent, listed.strip_url, listed.banner_overlay_opacity, listed.tampon_emoji],
    ['#a61b1b', '#fde047', 'https://x.test/banner-templates/template-19.png', 30, STAMP_SYMBOLS[1]]);
  assert.equal(payload({ banniere: NO_BANNER }).strip_url, null);
  const photo = payload({ banniere: 'data:image/jpeg;base64,AAAA', voile: 20 });
  assert.deepEqual([photo.strip_url, photo.banner_overlay_opacity], ['https://img.test/photo.jpg', 20]);
});

test('un choix abîmé revient au modèle', () => {
  const carte = parseFirstCard(stored({ ...base, couleurs: { fond: 'red;}', texte: '#fff', accent: 1 }, banniere: 'https://pirate.test/a.png', tampon: '<b>', voile: 900 }))!;
  assert.deepEqual([carte.couleurs, carte.banniere, carte.tampon, carte.voile], [null, null, null, 60]);
  // Une carte gardée avant l'arrivée de ces choix reste valable.
  const { couleurs: _c, banniere: _b, motif: _m, voile: _v, tampon: _t, ...ancienne } = base;
  assert.deepEqual(parseFirstCard(stored(ancienne)), base);
});

test('changer de métier change le style, mais garde sa photo et son cadeau', () => {
  const photo = 'data:image/jpeg;base64,AAAA';
  const carte = { ...base, recompense: 'Un apéro', banniere: photo, couleurs: COLOR_CHOICES[0], tampon: '🎁' };
  assert.equal(withMetier(carte, carte.metier), carte);
  const autre = withMetier(carte, 'cafe');
  assert.deepEqual([autre.banniere, autre.couleurs, autre.tampon, autre.recompense], [photo, null, null, 'Un apéro']);
  assert.equal(withMetier({ ...carte, banniere: NO_BANNER }, 'cafe').banniere, null);
});

test('chaque motif se dessine aux couleurs choisies', async () => {
  assert.equal(new Set(MOTIF_IDS).size, MOTIF_IDS.length);
  for (const { id } of CARD_PRESETS) assert.ok(MOTIF_THEMES.some((theme) => theme.id === THEME_FOR_METIER[id]), id);
  for (const banniere of MOTIF_IDS) {
    for (const motif of [{ fond: '#0c4a6e', dessin: '#fde047' }, { fond: '#fce7f3', dessin: '#be185d' }]) {
      const svg = motifOf(parseFirstCard(stored({ ...base, banniere, motif }))!)!;
      assert.ok(svg.includes(motif.fond) && svg.includes(motif.dessin) && !/undefined|NaN/.test(svg), banniere);
      const { width, height } = await sharp(Buffer.from(svg)).metadata();
      assert.deepEqual([width, height], [750, 246]);
      // Une image unie voudrait dire que le dessin manque.
      assert.ok((await sharp(Buffer.from(svg)).stats()).channels.some(({ stdev }) => stdev > 3), banniere);
    }
  }
});

test('un motif suit les couleurs de la carte, sauf si le commerçant en choisit d’autres', () => {
  const carte = parseFirstCard(stored({ ...base, banniere: MOTIF_IDS[0], couleurs: COLOR_CHOICES[2] }))!;
  assert.deepEqual(designOf(carte).motif, { fond: COLOR_CHOICES[2].fond, dessin: COLOR_CHOICES[2].accent });
  assert.match(previewOf(carte).banner!, /^data:image\/svg\+xml,/);
  const image = String(firstCardPayload(carte, 'https://x.test', null, 'https://img.test/motif.jpg').strip_url);
  assert.equal(image.split('?')[0], 'https://img.test/motif.jpg');
  assert.deepEqual(motifFromUrl(image), { banniere: MOTIF_IDS[0], motif: designOf(carte).motif });
  for (const [banniere, motif] of [['motif:pirate:grands', null], [MOTIF_IDS[0], { fond: '#fff"/><script>', dessin: '#000000' }]] as const) {
    const lue = parseFirstCard(stored({ ...base, banniere, motif }))!;
    assert.equal(lue.motif, null);
    assert.ok(!(motifOf(lue) ?? '').includes('script'));
  }
});

test('le voile réglé est gardé, celui des anciennes cartes reste automatique', () => {
  const banniere = '/banner-templates/template-19.png';
  const { motif: _m, ...ancienne } = { ...base, banniere, voile: 0 };
  assert.equal(designOf(parseFirstCard(stored(ancienne))!).voile, 30);
  assert.equal(designOf(parseFirstCard(stored({ ...base, banniere, voile: 0 }))!).voile, 0);
  assert.equal(designOf(parseFirstCard(stored({ ...base, banniere, voile: 900 }))!).voile, 60);
});

test('les couleurs du logo donnent des palettes lisibles', () => {
  const pixels = (...parts: [number[], number][]) => parts.flatMap(([rgb, n]) => Array.from({ length: n }, () => [...rgb, 255]).flat());
  assert.deepEqual(mainColors(pixels([[255, 255, 255], 500], [[20, 20, 20], 300], [[200, 30, 40], 100], [[10, 60, 160], 60])), ['#c81e28', '#0a3ca0', '#141414']);
  assert.deepEqual(mainColors([200, 0, 0, 0]), []);
  for (const colors of [['#c81e28', '#0a3ca0'], ['#ffd400'], ['#141414'], ['#fff2b0', '#101010']]) {
    const palettes = logoPalettes(colors);
    assert.ok(palettes.length);
    for (const { fond, texte, accent } of palettes) assert.ok(contrast(fond, texte) >= 4.4 && contrast(fond, accent) >= 3, `${fond} ${texte} ${accent}`);
  }
});
