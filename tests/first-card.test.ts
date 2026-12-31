import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { carteSchema } from '../api/routes/cartes';
import { CARD_PRESETS } from '../src/lib/card-presets';
import { STAMP_CHOICES, cardPreviewHtml, firstCardPayload, initials, parseFirstCard, previewOf, readableOn, type FirstCard } from '../src/lib/first-card';

const base: FirstCard = { metier: 'restaurant', nom: 'Chez Léo', total: 8, recompense: '1 dessert offert', logo: null, pret: true, designer: false };
const stored = (carte: unknown, date = Date.now()) => JSON.stringify({ date, carte });
const luminance = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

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
