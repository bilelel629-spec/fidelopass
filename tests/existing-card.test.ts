import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carteSchema } from '../api/routes/cartes';
import { MOTIF_IDS } from '../src/lib/card-motifs';
import { BANNERS } from '../src/lib/card-presets';
import { cardChanges, cardFromRow, existingCardPreview, imagesToSend, previewIsPartial, type CardRow, type PointSettings } from '../src/lib/existing-card';
import { designOf, NO_BANNER, type FirstCard } from '../src/lib/first-card';

const tampons: CardRow = {
  id: 'a', nom: 'Chez Léo', type: 'tampons', tampons_total: 10, recompense_description: '1 café offert', description: '10 passages = 1 café offert',
  couleur_fond: '#064E3B', couleur_texte: '#ffffff', couleur_accent: '#34d399', logo_url: 'https://img.test/logo.png', strip_url: null,
  tampon_emoji: null, tampon_icon_url: null, banner_overlay_opacity: 0, pattern_type: 'none', strip_position: '50:50', strip_layout: 'background', couleur_fond_2: null,
};
const riche: CardRow = {
  ...tampons, type: 'points', points_par_euro: 2, points_recompense: 150, rewards_multi_enabled: true, rewards_config: [{ seuil: 50, recompense: 'Café' }, { seuil: 150, recompense: 'Repas' }],
  description: 'Mon texte', strip_url: 'https://img.test/vitrine.jpg', tampon_icon_url: 'https://img.test/icone.png', banner_overlay_opacity: 70,
  pattern_type: 'dots', strip_position: '10:80', strip_layout: 'top', couleur_fond_2: '#111111', gradient_angle: 90, vip_tiers: [{ nom: 'Or', seuil: 500 }],
};
const changer = (row: CardRow, change: Partial<FirstCard> = {}, points: PointSettings | null = null, images = {}) => cardChanges(row, { ...cardFromRow(row), ...change }, points, 'https://www.fidelopass.com', images);

test('une carte ouverte sans rien toucher n’envoie rien', () => {
  const lignes = [tampons, riche, { ...riche, rewards_multi_enabled: false }, { ...tampons, tampons_total: 20, strip_url: `https://www.fidelopass.com${BANNERS[3].src}`, banner_overlay_opacity: 85 }, { ...tampons, strip_url: 'abc', logo_url: '' }, { id: 'vide', type: 'tampons' }];
  for (const row of lignes) {
    const points = row.type === 'points' ? { parEuro: 2, seuil: 150 } : null;
    assert.deepEqual(changer(row, {}, points), {}, row.description);
    assert.deepEqual(imagesToSend(row, cardFromRow(row)), { logo: false, banniere: false });
    assert.match(existingCardPreview(row, cardFromRow(row), points), /<svg/);
  }
});

test('seul ce qui change est envoyé, et le serveur n’y ajoute rien', () => {
  const cas: Array<[CardRow, Partial<FirstCard>, Record<string, unknown>]> = [
    [tampons, { nom: ' Chez Léa ' }, { nom: 'Chez Léa' }],
    [tampons, { total: 8 }, { tampons_total: 8, description: '8 passages = 1 café offert' }],
    [{ ...tampons, description: 'Mon texte' }, { total: 8 }, { tampons_total: 8 }],
    [tampons, { tampon: '🍕' }, { tampon_emoji: '🍕', tampon_icon_url: null }],
    [tampons, { voile: 30 }, { banner_overlay_opacity: 30 }],
    [riche, { couleurs: { fond: '#064e3b', texte: '#eeeeee', accent: '#34d399' } }, { couleur_texte: '#eeeeee' }],
    [riche, { couleurs: { fond: '#222222', texte: '#ffffff', accent: '#34d399' } }, { couleur_fond: '#222222', couleur_fond_2: null }],
  ];
  for (const [row, change, attendu] of cas) {
    const envoi = changer(row, change);
    assert.deepEqual(envoi, attendu);
    assert.deepEqual(carteSchema.partial().parse(envoi), attendu);
  }
});

test('une nouvelle bannière remplace l’ancienne et son cadrage', () => {
  const remise = { strip_position: '50:50', pattern_type: 'none', strip_layout: 'background' };
  assert.deepEqual(changer(riche, { banniere: BANNERS[1].src, voile: null }), { strip_url: `https://www.fidelopass.com${BANNERS[1].src}`, banner_overlay_opacity: BANNERS[1].voile ?? 0, ...remise });
  assert.deepEqual(changer(riche, { banniere: NO_BANNER, voile: null }), { strip_url: null, banner_overlay_opacity: 0, couleur_fond_2: null, ...remise });
  const photo = { banniere: 'data:image/jpeg;base64,AAAA', voile: 20 };
  assert.deepEqual(imagesToSend(tampons, { ...cardFromRow(tampons), ...photo }), { logo: false, banniere: true });
  assert.deepEqual(changer(tampons, photo, null, { banniere: 'https://img.test/p.jpg' }), { strip_url: 'https://img.test/p.jpg', banner_overlay_opacity: 20 });
  assert.equal(previewIsPartial(riche, cardFromRow(riche)), true);
  assert.equal(previewIsPartial(riche, { ...cardFromRow(riche), banniere: BANNERS[1].src }), false);
});

test('un motif enregistré se rouvre et suit les couleurs de la carte', () => {
  const { strip_url } = changer(tampons, { banniere: MOTIF_IDS[2] }, null, { banniere: 'https://img.test/m.jpg' });
  assert.ok(carteSchema.partial().safeParse({ strip_url }).success);
  const row = { ...tampons, strip_url };
  const relue = cardFromRow(row);
  assert.deepEqual([relue.banniere, relue.motif], [MOTIF_IDS[2], null]);
  assert.deepEqual(changer(row), {});
  const rouge = { ...relue, couleurs: { ...relue.couleurs!, fond: '#aa0000' } };
  assert.equal(designOf(rouge).motif.fond, '#aa0000');
  assert.equal(imagesToSend(row, rouge).banniere, true);
  const perso = { ...relue, motif: { fond: '#123456', dessin: '#ffffff' } };
  const suite = cardFromRow({ ...row, ...cardChanges(row, perso, null, 'https://x.test', { banniere: 'https://img.test/n.jpg' }) });
  assert.deepEqual(suite.motif, perso.motif);
});

test('points et logo', () => {
  const simple = { ...riche, rewards_multi_enabled: false };
  assert.deepEqual(changer(simple, {}, { parEuro: 1.5, seuil: 200 }), { points_recompense: 200, points_par_euro: 1.5 });
  assert.deepEqual(changer(riche, { recompense: 'Autre' }, { parEuro: 2, seuil: 999 }), {});
  assert.match(existingCardPreview(simple, cardFromRow(simple), { parEuro: 2, seuil: 200 }), /POINTS<br>.*80</);
  assert.deepEqual(changer(tampons, { logo: null }, null, { logo: 'https://img.test/initiales.png' }), { logo_url: 'https://img.test/initiales.png' });
});
