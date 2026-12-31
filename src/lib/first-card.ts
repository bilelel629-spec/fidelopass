/**
 * Première carte, préparée sans compte puis créée quand l'abonnement est actif.
 * Elle reste sur l'appareil du commerçant : rien n'est envoyé avant son inscription.
 */
import { CARD_PRESETS, SUCCESS_MESSAGE, WELCOME_MESSAGE, type CardPreset } from './card-presets';

export type FirstCard = {
  metier: string;
  nom: string;
  total: number;
  recompense: string;
  /** Image carrée réduite, en data URL. */
  logo: string | null;
  /** Le commerçant a confirmé sa carte (sinon, simple saisie en cours). */
  pret: boolean;
  /** Il préfère confier la création à un designer. */
  designer: boolean;
};

const STORAGE_KEY = 'fidelopass_first_card';
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
export const STAMP_CHOICES = [5, 6, 8, 10, 12];
export const BRIEF_PREFILL_KEY = 'fidelopass_brief_prefill';

export function presetFor(metier: string): CardPreset {
  return CARD_PRESETS.find((preset) => preset.id === metier) ?? CARD_PRESETS[CARD_PRESETS.length - 1];
}

export const EMPTY_FIRST_CARD: FirstCard = { metier: '', nom: '', total: 10, recompense: '', logo: null, pret: false, designer: false };

/** Applique un modèle. Un cadeau déjà personnalisé est gardé ; celui du modèle précédent est remplacé. */
export function withMetier(carte: FirstCard, metier: string): FirstCard {
  const preset = presetFor(metier);
  const personnalise = Boolean(carte.recompense) && carte.recompense !== presetFor(carte.metier).reward;
  return {
    ...carte,
    metier: preset.id,
    recompense: personnalise ? carte.recompense : preset.reward,
    total: personnalise ? carte.total : preset.total,
  };
}

export function parseFirstCard(raw: string | null, now = Date.now()): FirstCard | null {
  try {
    const saved = JSON.parse(raw ?? 'null');
    if (!saved || typeof saved.date !== 'number' || now - saved.date > MAX_AGE_MS) return null;
    const { carte } = saved;
    const preset = presetFor(String(carte.metier ?? ''));
    const logo = typeof carte.logo === 'string' && /^data:image\/png;base64,/.test(carte.logo) ? carte.logo : null;
    const nom = String(carte.nom ?? '').trim().slice(0, 60);
    const recompense = String(carte.recompense ?? '').trim().slice(0, 80);
    return {
      metier: preset.id,
      nom,
      recompense,
      logo,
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

export function firstCardPayload(carte: FirstCard, origin: string, logoUrl: string | null) {
  const preset = presetFor(carte.metier);
  return {
    nom: carte.nom,
    description: `${carte.total} passages = ${carte.recompense}`,
    type: 'tampons',
    tampons_total: carte.total,
    recompense_description: carte.recompense,
    message_geo: preset.message,
    couleur_fond: preset.fond,
    couleur_texte: preset.texte,
    couleur_accent: preset.accent,
    logo_url: logoUrl,
    strip_url: new URL(preset.banner, origin).toString(),
    strip_position: '50:50',
    barcode_type: 'QR',
    label_client: preset.label,
    couleur_fond_2: null,
    pattern_type: 'none',
    tampon_emoji: preset.stamp,
    welcome_message: WELCOME_MESSAGE,
    success_message: SUCCESS_MESSAGE,
  };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

type PreviewCard = {
  nom: string; recompense: string; total: number; logo: string | null;
  fond: string; texte: string; accent: string; stamp: string; banner: string | null;
};

export function previewOf(carte: FirstCard): PreviewCard {
  const { fond, texte, accent, stamp, banner } = presetFor(carte.metier);
  return { nom: carte.nom, recompense: carte.recompense, total: carte.total, logo: carte.logo, fond, texte, accent, stamp, banner };
}

/** Aperçu de la carte. Les tampons suivent la même grille que la vraie image Wallet (api/services/strip-generator.ts). */
export function cardPreviewHtml(carte: PreviewCard, filled = 3): string {
  const cols = carte.total <= 6 ? carte.total : Math.ceil(carte.total / 2);
  const rows = Math.ceil(carte.total / cols);
  const radius = 26;
  const spacing = radius * 2.8;
  const startX = 375 - ((cols - 1) * spacing) / 2;
  const startY = 123 - ((rows - 1) * spacing) / 2;
  const stamps = Array.from({ length: carte.total }, (_, i) => {
    const x = startX + (i % cols) * spacing;
    const y = startY + Math.floor(i / cols) * spacing;
    const circle = i < filled
      ? `<circle cx="${x}" cy="${y}" r="${radius}" fill="${carte.accent}"/>`
      : `<circle cx="${x}" cy="${y}" r="${radius}" fill="rgba(255,255,255,.12)" stroke="rgba(255,255,255,.62)" stroke-width="3"/>`;
    return `${circle}<text x="${x}" y="${y + 1}" font-size="24" text-anchor="middle" dominant-baseline="central">${escapeHtml(carte.stamp)}</text>`;
  }).join('');
  const nom = escapeHtml(carte.nom || 'Votre commerce');
  const logo = carte.logo
    ? `<img src="${escapeHtml(carte.logo)}" alt="" style="width:2.25rem;height:2.25rem;object-fit:contain;border-radius:.5rem" />`
    : `<span style="display:grid;place-items:center;width:2.25rem;height:2.25rem;border-radius:.5rem;font-weight:800;font-size:.8rem;background:${carte.accent};color:${readableOn(carte.accent)}">${escapeHtml(initials(carte.nom || 'Votre commerce'))}</span>`;
  return `<div style="overflow:hidden;border-radius:1.1rem;background:${carte.fond};box-shadow:0 22px 44px -24px rgba(15,23,42,.75);border:1px solid rgba(15,23,42,.08)">
    <div style="display:flex;align-items:center;gap:.6rem;padding:.7rem .9rem">
      ${logo}
      <strong style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.98rem;color:${carte.texte}">${nom}</strong>
      <span style="text-align:right;font-size:.58rem;font-weight:700;letter-spacing:.08em;line-height:1.25;color:${carte.accent}">TAMPONS<br><span style="font-size:1rem;letter-spacing:0;color:${carte.texte}">${filled}/${carte.total}</span></span>
    </div>
    <svg viewBox="0 0 750 246" style="display:block;width:100%" aria-hidden="true">${carte.banner ? `<image href="${escapeHtml(carte.banner)}" width="750" height="246" preserveAspectRatio="xMidYMid slice"/>` : ''}${stamps}</svg>
    <div style="display:flex;justify-content:space-between;gap:1rem;padding:.65rem .9rem .8rem;color:${carte.texte};font-size:.9rem">
      <div><div style="font-size:.58rem;font-weight:700;letter-spacing:.08em;color:${carte.accent}">CLIENT</div>Marie</div>
      <div style="min-width:0;text-align:right;overflow-wrap:anywhere"><div style="font-size:.58rem;font-weight:700;letter-spacing:.08em;color:${carte.accent}">RÉCOMPENSE</div>${escapeHtml(carte.recompense || '…')}</div>
    </div>
  </div>`;
}

/** Sans logo, la carte porte les initiales du commerce plutôt qu'une image par défaut. */
export async function firstCardLogo(carte: FirstCard): Promise<Blob> {
  if (carte.logo) {
    const bytes = Uint8Array.from(atob(carte.logo.split(',')[1]), (char) => char.charCodeAt(0));
    return new Blob([bytes], { type: 'image/png' });
  }
  const { accent } = presetFor(carte.metier);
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

/** Réduit l'image choisie à 512 × 512 pour la garder sur l'appareil. */
export async function readLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(512 / image.naturalWidth, 512 / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    canvas.getContext('2d')!.drawImage(image, (512 - width) / 2, (512 - height) / 2, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
