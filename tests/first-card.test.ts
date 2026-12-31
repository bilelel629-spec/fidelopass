import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { carteSchema } from '../api/routes/cartes';
import { BANNERS, CARD_PRESETS, COLOR_CHOICES, colorsFrom, contrast } from '../src/lib/card-presets';
import { EMPTY_FIRST_CARD, NO_BANNER, STAMP_CHOICES, STAMP_SYMBOLS, designOf, withMetier, cardPreviewHtml, firstCardPayload, initials, parseFirstCard, previewOf, readableOn, type FirstCard } from '../src/lib/first-card';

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
  const { couleurs: _c, banniere: _b, voile: _v, tampon: _t, ...ancienne } = base;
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
