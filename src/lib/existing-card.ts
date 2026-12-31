/**
 * Carte déjà enregistrée, vue par l'éditeur simple « Ma carte ».
 * On n'envoie que ce que le commerçant a changé : tout le reste de sa carte garde ses réglages.
 */
import { isMotif } from './card-motifs';
import { BANNERS } from './card-presets';
import { designOf, isPhoto, motifFromUrl, motifUrl, NO_BANNER, previewOf, cardPreviewHtml, EMPTY_FIRST_CARD, type FirstCard } from './first-card';

export type CardRow = Record<string, any>;
export type PointSettings = { parEuro: number; seuil: number };

const color = (value: unknown, fallback: string) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback);
const same = (a: { fond: string; dessin: string }, b: { fond: string; dessin: string }) => a.fond.toLowerCase() === b.fond.toLowerCase() && a.dessin.toLowerCase() === b.dessin.toLowerCase();

/** Les paliers d'une carte à points se règlent dans les réglages avancés. */
export const hasTiers = (row: CardRow) => row.type === 'points' && row.rewards_multi_enabled === true;

export function cardFromRow(row: CardRow): FirstCard {
  const couleurs = {
    fond: color(row.couleur_fond, '#1a1a2e'),
    texte: color(row.couleur_texte, '#ffffff'),
    accent: color(row.couleur_accent, '#e94560'),
  };
  let banniere: string = NO_BANNER;
  let motif: FirstCard['motif'] = null;
  try {
    if (row.strip_url) {
      const dessin = motifFromUrl(row.strip_url);
      const { pathname } = new URL(row.strip_url);
      banniere = dessin?.banniere ?? BANNERS.find(({ src }) => src === pathname)?.src ?? row.strip_url;
      // Un motif aux couleurs de la carte continue de les suivre.
      if (dessin && !same(dessin.motif, { fond: couleurs.fond, dessin: couleurs.accent })) motif = dessin.motif;
    }
  } catch { /* adresse illisible : la carte s'affiche sans image */ }
  return {
    ...EMPTY_FIRST_CARD,
    nom: String(row.nom ?? ''),
    recompense: String(row.recompense_description ?? ''),
    total: Number(row.tampons_total ?? 10),
    logo: row.logo_url || null,
    couleurs,
    banniere,
    motif,
    voile: Number(row.banner_overlay_opacity ?? 0),
    // Une image personnelle passe avant le symbole ; sans rien, la carte montre une coche.
    tampon: row.tampon_icon_url ? '' : row.tampon_emoji || '✓',
  };
}

const pointsOf = (row: CardRow): PointSettings => ({ parEuro: Number(row.points_par_euro ?? 1), seuil: Number(row.points_recompense ?? 100) });

function bannerKey(carte: FirstCard): string {
  const { banner, motif } = designOf(carte);
  return isMotif(banner) ? [banner, motif.fond, motif.dessin].join().toLowerCase() : banner ?? '';
}

/** Images à envoyer avant d'enregistrer. */
export function imagesToSend(row: CardRow, carte: FirstCard) {
  const avant = cardFromRow(row);
  const { banner } = designOf(carte);
  return {
    logo: carte.logo !== avant.logo,
    banniere: bannerKey(carte) !== bannerKey(avant) && (isPhoto(banner) || isMotif(banner)),
  };
}

export function cardChanges(
  row: CardRow, carte: FirstCard, points: PointSettings | null, origin: string,
  images: { logo?: string | null; banniere?: string | null } = {},
): Record<string, unknown> {
  const avant = cardFromRow(row);
  const [ancien, nouveau] = [designOf(avant), designOf(carte)];
  const changes: Record<string, unknown> = {};
  const set = (field: string, before: unknown, after: unknown) => { if (before !== after) changes[field] = after; };
  const [nom, recompense] = [carte.nom.trim(), carte.recompense.trim()];
  set('nom', avant.nom.trim(), nom);
  if (!hasTiers(row)) set('recompense_description', avant.recompense.trim(), recompense);
  if (row.type === 'points') {
    if (points && !hasTiers(row)) set('points_recompense', pointsOf(row).seuil, points.seuil);
    if (points) set('points_par_euro', pointsOf(row).parEuro, points.parEuro);
  } else {
    set('tampons_total', avant.total, carte.total);
    if (carte.tampon !== avant.tampon) Object.assign(changes, { tampon_emoji: carte.tampon, tampon_icon_url: null });
    // Seul le texte écrit par la création de carte suit la nouvelle règle, jamais celui du commerçant.
    const description = (card: FirstCard) => `${card.total} passages = ${card.recompense.trim()}`;
    if (row.description === description(avant)) set('description', row.description, description(carte));
  }
  set('couleur_fond', ancien.fond, nouveau.fond);
  set('couleur_texte', ancien.texte, nouveau.texte);
  set('couleur_accent', ancien.accent, nouveau.accent);
  set('banner_overlay_opacity', ancien.voile, nouveau.voile);
  if (carte.logo !== avant.logo) changes.logo_url = images.logo ?? null;
  if (bannerKey(carte) !== bannerKey(avant)) {
    const { banner } = nouveau;
    changes.strip_url = isMotif(banner) ? images.banniere && motifUrl(carte, images.banniere)
      : isPhoto(banner) ? images.banniere : banner && new URL(banner, origin).toString();
    // La nouvelle image est déjà à la bonne taille : l'ancien cadrage et l'ancien motif ne s'appliquent plus.
    if (row.strip_position && row.strip_position !== '50:50') changes.strip_position = '50:50';
    if (row.pattern_type && row.pattern_type !== 'none') changes.pattern_type = 'none';
    if (row.strip_layout && row.strip_layout !== 'background') changes.strip_layout = 'background';
  }
  if (row.couleur_fond_2 && !keepsGradient(row, carte)) changes.couleur_fond_2 = null;
  return changes;
}

function keepsGradient(row: CardRow, carte: FirstCard): boolean {
  const avant = cardFromRow(row);
  return designOf(avant).fond === designOf(carte).fond && !(carte.banniere === NO_BANNER && avant.banniere !== NO_BANNER);
}

export function existingCardPreview(row: CardRow, carte: FirstCard, points: PointSettings | null): string {
  const preview = previewOf(carte);
  const seuil = points?.seuil ?? pointsOf(row).seuil;
  const palier = hasTiers(row) && Array.isArray(row.rewards_config) ? row.rewards_config[0] : null;
  return cardPreviewHtml({
    ...preview,
    recompense: palier?.recompense ?? preview.recompense,
    icone: carte.tampon === '' ? row.tampon_icon_url : null,
    degrade: row.couleur_fond_2 && keepsGradient(row, carte) ? { fond: row.couleur_fond_2, angle: Number(row.gradient_angle ?? 135) } : null,
    ...(row.type === 'points' ? { points: Math.round(Number(palier?.seuil ?? seuil) * 0.4) } : {}),
  });
}

/** Réglages avancés que l'aperçu ne dessine pas. */
export const previewIsPartial = (row: CardRow, carte: FirstCard) => bannerKey(carte) === bannerKey(cardFromRow(row))
  && ((row.pattern_type ?? 'none') !== 'none' || ['top', 'bottom'].includes(row.strip_layout));
