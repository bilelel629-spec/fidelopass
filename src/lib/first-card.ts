/**
 * Première carte, préparée sans compte puis créée quand l'abonnement est actif.
 * Elle reste sur l'appareil du commerçant. Seul l'essai sur téléphone, qu'il demande, l'envoie au serveur pour 24 h.
 */
import { MOTIF_IDS, isMotif, motifSvg } from './card-motifs';
import { BANNERS, CARD_PRESETS, SUCCESS_MESSAGE, WELCOME_MESSAGE, colorsFrom, contrast, mainColors, type CardColors, type CardPreset } from './card-presets';

export type MotifColors = { fond: string; dessin: string };

export type FirstCard = {
  metier: string;
  nom: string;
  total: number;
  recompense: string;
  /** Image carrée réduite, en data URL. */
  logo: string | null;
  /** Couleurs choisies par le commerçant ; sinon, celles qui vont avec l'image. */
  couleurs: CardColors | null;
  /** Image du modèle (null), une autre de la liste, un motif à ses couleurs, sa photo (data URL) ou NO_BANNER. */
  banniere: string | null;
  /** Couleurs du motif ; null : celles de la carte. */
  motif: MotifColors | null;
  /** Assombrit l'image, en % ; null : juste ce qu'il faut pour voir les tampons. */
  voile: number | null;
  /** Symbole du tampon ; null : celui du modèle. */
  tampon: string | null;
  /** Le commerçant a confirmé sa carte (sinon, simple saisie en cours). */
  pret: boolean;
  /** Il préfère confier la création à un designer. */
  designer: boolean;
};

const STORAGE_KEY = 'fidelopass_first_card';
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
export const MAX_VEIL = 60;
export const STAMP_CHOICES = [4, 5, 6, 7, 8, 9, 10, 11, 12];
export const NO_BANNER = 'aucune';
export const STAMP_SYMBOLS = [...new Set([...CARD_PRESETS.map((preset) => preset.stamp), '❤️', '🎁', '🐾', '🍦', '🥐', '👕',
  '🍣', '🍜', '🌮', '🥗', '🍗', '🐟', '🍎', '🍷', '🍺', '🍹', '🍰', '🍪', '💇', '💆', '💄', '💎', '👗', '👟', '👓', '📚', '🎮', '🚗', '🔧', '🏠', '⚽', '💪', '🔥', '👑'])];
export const BRIEF_PREFILL_KEY = 'fidelopass_brief_prefill';

export function presetFor(metier: string): CardPreset {
  return CARD_PRESETS.find((preset) => preset.id === metier) ?? CARD_PRESETS[CARD_PRESETS.length - 1];
}

export const EMPTY_FIRST_CARD: FirstCard = { metier: '', nom: '', total: 10, recompense: '', logo: null, couleurs: null, banniere: null, motif: null, voile: null, tampon: null, pret: false, designer: false };

/** Applique un modèle. Le cadeau personnalisé et la photo du commerçant sont gardés ; le reste suit le nouveau métier. */
export function withMetier(carte: FirstCard, metier: string): FirstCard {
  const preset = presetFor(metier);
  if (carte.recompense && preset.id === carte.metier) return carte;
  const personnalise = Boolean(carte.recompense) && carte.recompense !== presetFor(carte.metier).reward;
  return {
    ...carte,
    metier: preset.id,
    recompense: personnalise ? carte.recompense : preset.reward,
    total: personnalise ? carte.total : preset.total,
    ...(isPhoto(carte.banniere) ? {} : { banniere: null, voile: null }),
    motif: null,
    couleurs: null,
    tampon: null,
  };
}

export function isPhoto(banniere: string | null): banniere is string {
  return typeof banniere === 'string' && /^data:image\/jpeg;base64,/.test(banniere);
}

/** Ce que la carte montre vraiment, une fois les choix du commerçant appliqués au modèle. */
export function designOf(carte: FirstCard) {
  const preset = presetFor(carte.metier);
  const src = carte.banniere ?? preset.banner;
  const listed = BANNERS.find((banner) => banner.src === src);
  const auto = listed && src !== preset.banner
    ? CARD_PRESETS.find((other) => other.banner === src) ?? { ...colorsFrom(listed.fond), accent: listed.accent }
    : preset;
  const { fond, texte, accent } = carte.couleurs ?? auto;
  return {
    fond, texte, accent,
    stamp: carte.tampon ?? preset.stamp,
    banner: src === NO_BANNER ? null : src,
    motif: carte.motif ?? { fond, dessin: accent },
    voile: carte.voile ?? listed?.voile ?? 0,
  };
}

/** Bannière dessinée aux couleurs choisies. Null pour une image ordinaire. */
export function motifOf(carte: FirstCard): string | null {
  const { banner, motif } = designOf(carte);
  // Les tampons vides sont blancs : ils se perdent sur un fond clair.
  return isMotif(banner) ? motifSvg(banner, motif.fond, motif.dessin, contrast(motif.fond, '#ffffff') < 3) : null;
}

/** Note le motif et ses couleurs dans l'adresse de l'image, pour pouvoir le modifier plus tard. */
export function motifUrl(carte: FirstCard, url: string): string {
  const { banner, motif } = designOf(carte);
  if (!isMotif(banner) || !/^https?:/.test(url)) return url;
  const adresse = new URL(url);
  adresse.searchParams.set('motif', [banner.slice('motif:'.length), motif.fond.slice(1), motif.dessin.slice(1)].join(':'));
  return adresse.toString();
}

/** Retrouve le motif noté par motifUrl. Null pour une image ordinaire. */
export function motifFromUrl(url: string): { banniere: string; motif: MotifColors } | null {
  const [theme, style, fond, dessin] = (new URL(url).searchParams.get('motif') ?? '').split(':');
  const banniere = `motif:${theme}:${style}`;
  return MOTIF_IDS.includes(banniere) && [fond, dessin].every((color) => /^[0-9a-f]{6}$/i.test(color ?? ''))
    ? { banniere, motif: { fond: `#${fond}`, dessin: `#${dessin}` } } : null;
}

export const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

export function parseFirstCard(raw: string | null, now = Date.now()): FirstCard | null {
  try {
    const saved = JSON.parse(raw ?? 'null');
    if (!saved || typeof saved.date !== 'number' || now - saved.date > MAX_AGE_MS) return null;
    const { carte } = saved;
    const preset = presetFor(String(carte.metier ?? ''));
    const logo = typeof carte.logo === 'string' && /^data:image\/png;base64,/.test(carte.logo) ? carte.logo : null;
    const nom = String(carte.nom ?? '').trim().slice(0, 60);
    const recompense = String(carte.recompense ?? '').trim().slice(0, 80);
    const colors = carte.couleurs;
    const hex = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    const { banniere, motif } = carte;
    // Avant les réglages de bannière, 0 voulait dire « automatique » pour les images de la liste.
    const reglee = motif !== undefined || isPhoto(banniere);
    return {
      metier: preset.id,
      nom,
      recompense,
      logo,
      couleurs: colors && hex(colors.fond) && hex(colors.texte) && hex(colors.accent)
        ? { fond: colors.fond, texte: colors.texte, accent: colors.accent } : null,
      banniere: banniere === NO_BANNER || isPhoto(banniere) || BANNERS.some((banner) => banner.src === banniere) || MOTIF_IDS.includes(banniere) ? banniere : null,
      motif: motif && hex(motif.fond) && hex(motif.dessin) ? { fond: motif.fond, dessin: motif.dessin } : null,
      voile: reglee && Number.isInteger(carte.voile) ? Math.min(MAX_VEIL, Math.max(0, carte.voile)) : null,
      tampon: STAMP_SYMBOLS.includes(carte.tampon) ? carte.tampon : null,
      total: STAMP_CHOICES.includes(carte.total) ? carte.total : preset.total,
      pret: carte.pret === true && nom.length >= 2 && (recompense.length > 0 || carte.designer === true),
      designer: carte.designer === true,
    };
  } catch {
    return null;
  }
}

export function loadFirstCard(): FirstCard | null {
  try { return parseFirstCard(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

/** Renvoie faux si le navigateur refuse de garder la carte. */
export function saveFirstCard(carte: FirstCard): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: Date.now(), carte }));
    return true;
  } catch {
    return false;
  }
}

export function clearFirstCard() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* rien à effacer */ }
}

export function initials(nom: string): string {
  const words = nom.trim().split(/[\s'’-]+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => Array.from(word)[0]) : Array.from(words[0] ?? '').slice(0, 2);
  return letters.join('').toUpperCase() || '★';
}

/** Noir ou blanc, selon ce qui se lit le mieux sur la couleur. */
export function readableOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111827' : '#ffffff';
}

/** `photoUrl` : adresse de sa photo ou de son motif une fois envoyés ; les images de la liste sont déjà sur le site. */
export function firstCardPayload(carte: FirstCard, origin: string, logoUrl: string | null, photoUrl: string | null = null) {
  const preset = presetFor(carte.metier);
  const { fond, texte, accent, stamp, banner, voile } = designOf(carte);
  return {
    nom: carte.nom,
    description: `${carte.total} passages = ${carte.recompense}`,
    type: 'tampons',
    tampons_total: carte.total,
    recompense_description: carte.recompense,
    message_geo: preset.message,
    couleur_fond: fond,
    couleur_texte: texte,
    couleur_accent: accent,
    logo_url: logoUrl,
    strip_url: isPhoto(banner) ? photoUrl : isMotif(banner) ? photoUrl && motifUrl(carte, photoUrl) : banner && new URL(banner, origin).toString(),
    banner_overlay_opacity: voile,
    strip_position: '50:50',
    barcode_type: 'QR',
    label_client: preset.label,
    couleur_fond_2: null,
    pattern_type: 'none',
    tampon_emoji: stamp,
    welcome_message: WELCOME_MESSAGE,
    success_message: SUCCESS_MESSAGE,
  };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

type PreviewCard = {
  nom: string; recompense: string; total: number; logo: string | null;
  fond: string; texte: string; accent: string; stamp: string; banner: string | null; voile?: number;
  /** Réglages que seul l'éditeur avancé propose. */
  icone?: string | null; degrade?: { fond: string; angle: number } | null;
  /** Carte à points : le solde remplace les tampons. */
  points?: number;
};

export function previewOf(carte: FirstCard): PreviewCard {
  const design = designOf(carte);
  const motif = motifOf(carte);
  return { nom: carte.nom, recompense: carte.recompense, total: carte.total, logo: carte.logo, ...design, banner: motif ? svgUrl(motif) : design.banner };
}

/** Aperçu de la carte. Les tampons suivent la même grille que la vraie image Wallet (api/services/strip-generator.ts). */
export function cardPreviewHtml(carte: PreviewCard, filled = 3): string {
  // Comme sur la vraie carte : douze ronds au plus, le total exact reste écrit en haut.
  const ronds = Math.max(1, Math.min(12, carte.total));
  const cols = ronds <= 6 ? ronds : Math.ceil(ronds / 2);
  const rows = Math.ceil(ronds / cols);
  const radius = 26;
  const spacing = radius * 2.8;
  const startX = 375 - ((cols - 1) * spacing) / 2;
  const startY = 123 - ((rows - 1) * spacing) / 2;
  const stamps = Array.from({ length: carte.points === undefined ? ronds : 0 }, (_, i) => {
    const x = startX + (i % cols) * spacing;
    const y = startY + Math.floor(i / cols) * spacing;
    const circle = i < filled
      ? `<circle cx="${x}" cy="${y}" r="${radius}" fill="${carte.accent}"/>`
      : `<circle cx="${x}" cy="${y}" r="${radius}" fill="rgba(255,255,255,.12)" stroke="${carte.banner ? 'rgba(255,255,255,.62)' : `${carte.accent}73`}" stroke-width="3"/>`;
    if (carte.icone) return `${circle}<image href="${escapeHtml(carte.icone)}" x="${x - 14}" y="${y - 14}" width="28" height="28"/>`;
    if (carte.stamp === '✓') return i < filled ? `${circle}<path d="M${x - 12} ${y}l9 10 15-18" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` : circle;
    return `${circle}<text x="${x}" y="${y + 1}" font-size="24" text-anchor="middle" dominant-baseline="central">${escapeHtml(carte.stamp)}</text>`;
  }).join('');
  let fond = '';
  if (carte.banner) {
    fond = `<image href="${escapeHtml(carte.banner)}" width="750" height="246" preserveAspectRatio="xMidYMid slice"/>${carte.voile ? `<rect width="750" height="246" opacity="${carte.voile / 100}"/>` : ''}`;
  } else if (carte.degrade) {
    const angle = ((carte.degrade.angle - 90) * Math.PI) / 180;
    const [dx, dy] = [Math.cos(angle) / 2, Math.sin(angle) / 2];
    fond = `<linearGradient id="degrade" x1="${0.5 - dx}" y1="${0.5 - dy}" x2="${0.5 + dx}" y2="${0.5 + dy}"><stop stop-color="${carte.fond}"/><stop offset="1" stop-color="${carte.degrade.fond}"/></linearGradient><rect width="750" height="246" fill="url(#degrade)"/>`;
  }
  if (carte.points !== undefined && !carte.banner) fond += '<rect x="75" y="135" width="600" height="8" rx="4" fill="#fff" opacity=".2"/>';
  const nom = escapeHtml(carte.nom || 'Votre commerce');
  const logo = carte.logo
    ? `<img src="${escapeHtml(carte.logo)}" alt="" style="width:2.25rem;height:2.25rem;object-fit:contain;border-radius:.5rem" />`
    : `<span style="display:grid;place-items:center;width:2.25rem;height:2.25rem;border-radius:.5rem;font-weight:800;font-size:.8rem;background:${carte.accent};color:${readableOn(carte.accent)}">${escapeHtml(initials(carte.nom || 'Votre commerce'))}</span>`;
  return `<div style="overflow:hidden;border-radius:1.1rem;background:${carte.fond};box-shadow:0 22px 44px -24px rgba(15,23,42,.75);border:1px solid rgba(15,23,42,.08)">
    <div style="display:flex;align-items:center;gap:.6rem;padding:.7rem .9rem">
      ${logo}
      <strong style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.98rem;color:${carte.texte}">${nom}</strong>
      <span style="text-align:right;font-size:.58rem;font-weight:700;letter-spacing:.08em;line-height:1.25;color:${carte.accent}">${carte.points === undefined ? 'TAMPONS' : 'POINTS'}<br><span style="font-size:1rem;letter-spacing:0;color:${carte.texte}">${carte.points ?? `${Math.min(filled, carte.total)}/${carte.total}`}</span></span>
    </div>
    <svg viewBox="0 0 750 246" style="display:block;width:100%" aria-hidden="true">${fond}${stamps}</svg>
    <div style="display:flex;justify-content:space-between;gap:1rem;padding:.65rem .9rem .8rem;color:${carte.texte};font-size:.9rem">
      <div><div style="font-size:.58rem;font-weight:700;letter-spacing:.08em;color:${carte.accent}">CLIENT</div>Marie</div>
      <div style="min-width:0;text-align:right;overflow-wrap:anywhere"><div style="font-size:.58rem;font-weight:700;letter-spacing:.08em;color:${carte.accent}">RÉCOMPENSE</div>${escapeHtml(carte.recompense || '…')}</div>
    </div>
  </div>`;
}

export function dataUrlBlob(url: string): Blob {
  const bytes = Uint8Array.from(atob(url.split(',')[1]), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: url.slice(5, url.indexOf(';')) });
}

/** Bannière à envoyer avec la vraie carte : sa photo ou son motif. Null si elle est déjà sur le site. */
export async function firstCardBanner(carte: FirstCard): Promise<Blob | null> {
  if (isPhoto(carte.banniere)) return dataUrlBlob(carte.banniere);
  const svg = motifOf(carte);
  if (!svg) return null;
  const image = new Image();
  image.src = svgUrl(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1500;
  canvas.height = 492;
  canvas.getContext('2d')!.drawImage(image, 0, 0, 1500, 492);
  return dataUrlBlob(canvas.toDataURL('image/jpeg', 0.92));
}

/** Image gardée sur l'appareil, ou déjà envoyée. */
async function imageBlob(url: string): Promise<Blob> {
  return url.startsWith('data:') ? dataUrlBlob(url) : (await fetch(url)).blob();
}

/** Couleurs principales de son logo. */
export async function logoColors(logo: string): Promise<string[]> {
  return drawImage(await imageBlob(logo), (image) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, 64, 64);
    return mainColors(context.getImageData(0, 0, 64, 64).data);
  });
}

/** Sans logo, la carte porte les initiales du commerce plutôt qu'une image par défaut. */
export async function firstCardLogo(carte: FirstCard): Promise<Blob> {
  if (carte.logo) return dataUrlBlob(carte.logo);
  const { accent } = designOf(carte);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const context = canvas.getContext('2d')!;
  context.fillStyle = accent;
  context.fillRect(0, 0, 512, 512);
  context.fillStyle = readableOn(accent);
  context.font = '800 230px Inter, -apple-system, Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(initials(carte.nom), 256, 270);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Logo indisponible.'))), 'image/png'));
}

async function drawImage<T>(file: Blob, draw: (image: HTMLImageElement) => T): Promise<T> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return draw(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Réduit l'image choisie à 512 × 512 pour la garder sur l'appareil. */
export function readLogo(file: File): Promise<string> {
  return drawImage(file, (image) => {
    const scale = Math.min(512 / image.naturalWidth, 512 / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    canvas.getContext('2d')!.drawImage(image, (512 - width) / 2, (512 - height) / 2, width, height);
    return canvas.toDataURL('image/png');
  });
}

/** Recadre sa photo au format de la bannière et mesure le voile nécessaire pour voir les tampons vides. */
export function readBanner(file: File): Promise<Pick<FirstCard, 'banniere' | 'voile'>> {
  return drawImage(file, (image) => {
    const canvas = document.createElement('canvas');
    canvas.width = 750;
    canvas.height = 246;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 750, 246);
    const scale = Math.max(750 / image.naturalWidth, 246 / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, (750 - width) / 2, (246 - height) / 2, width, height);
    const { data } = context.getImageData(0, 0, 750, 246);
    let light = 0;
    for (let i = 0; i < data.length; i += 4) light += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    light /= data.length / 4;
    return { banniere: canvas.toDataURL('image/jpeg', 0.85), voile: light > 200 ? 35 : light > 150 ? 20 : 0 };
  });
}
