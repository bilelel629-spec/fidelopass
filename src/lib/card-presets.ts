/** Modèles de carte par métier, partagés par la création rapide et l'éditeur complet. */
export type CardPreset = {
  id: string;
  name: string;
  badge: string;
  fond: string;
  texte: string;
  accent: string;
  fond2: string;
  stamp: string;
  total: number;
  reward: string;
  label: string;
  desc: string;
  message: string;
  banner: string;
};

export const CARD_PRESETS: CardPreset[] = [
  { id: 'restaurant', name: 'Restaurant', badge: 'RS', fond: '#064e3b', texte: '#ffffff', accent: '#34d399', fond2: '#065f46', stamp: '🍽️', total: 8, reward: '1 dessert offert', label: 'Client', desc: 'Cumulez des tampons à chaque repas', message: 'Une récompense vous attend au restaurant.', banner: '/banner-templates/restaurant-table.png' },
  { id: 'cafe', name: 'Café', badge: 'CA', fond: '#f3e4d3', texte: '#4a250c', accent: '#7a451d', fond2: '#e2c6a5', stamp: '☕', total: 10, reward: '1 café offert', label: 'Client', desc: '10 passages = 1 café offert', message: 'Votre café vous attend !', banner: '/banner-templates/cafe.png' },
  { id: 'pizzeria', name: 'Pizzeria', badge: 'PZ', fond: '#590306', texte: '#ffffff', accent: '#fc851d', fond2: '#7c1608', stamp: '🍕', total: 10, reward: '1 pizza offerte', label: 'Client', desc: '10 passages = 1 pizza offerte', message: 'Votre pizza vous attend !', banner: '/banner-templates/template-01.png' },
  { id: 'snack', name: 'Burger, snack', badge: 'SN', fond: '#065f3e', texte: '#ffffff', accent: '#fbbf24', fond2: '#0b7a4f', stamp: '🍔', total: 10, reward: '1 menu offert', label: 'Client', desc: '10 passages = 1 menu offert', message: 'Votre menu vous attend !', banner: '/banner-templates/template-12.png' },
  { id: 'patisserie', name: 'Boulangerie, pâtisserie', badge: 'PT', fond: '#ece9fe', texte: '#2e1f5e', accent: '#7c5bd6', fond2: '#ede9fe', stamp: '🧁', total: 8, reward: '1 pâtisserie offerte', label: 'Client', desc: 'Votre carte gourmande', message: 'Votre douceur vous attend !', banner: '/banner-templates/patisserie-carte.png' },
  { id: 'coiffeur', name: 'Coiffeur, barbier', badge: 'CF', fond: '#1d1f1e', texte: '#f8fafc', accent: '#e7c27d', fond2: '#111827', stamp: '✂️', total: 8, reward: '1 coupe offerte', label: 'Client', desc: 'Une coupe offerte après 8 passages', message: 'Votre salon vous attend.', banner: '/banner-templates/coiffeur.png' },
  { id: 'beaute', name: 'Institut de beauté', badge: 'BE', fond: '#fbe6d9', texte: '#5b2a35', accent: '#b0566a', fond2: '#f7d6c5', stamp: '🌿', total: 8, reward: '1 soin offert', label: 'Client', desc: 'Un soin offert après 8 passages', message: 'Votre moment de détente vous attend.', banner: '/banner-templates/beaute-carte.png' },
  { id: 'ongles', name: 'Ongles', badge: 'NA', fond: '#fff0e5', texte: '#8f3413', accent: '#cf5f33', fond2: '#fee1d0', stamp: '💅', total: 8, reward: '1 nail art offert', label: 'Client', desc: 'Votre carte privilège', message: 'Votre avantage beauté est disponible.', banner: '/banner-templates/ongles-carte.png' },
  { id: 'fleuriste', name: 'Fleuriste', badge: 'FL', fond: '#f7f2ec', texte: '#1f2937', accent: '#9b5a9f', fond2: '#f4e8f4', stamp: '🌸', total: 10, reward: '1 bouquet offert', label: 'Client', desc: 'Des attentions fleuries à chaque passage', message: 'Une attention fleurie vous attend.', banner: '/banner-templates/fleuriste-carte.png' },
  { id: 'boucherie', name: 'Boucherie', badge: 'BC', fond: '#111827', texte: '#fff3d1', accent: '#ffe7bd', fond2: '#1f2937', stamp: '🥩', total: 8, reward: '10 € offerts', label: 'Client', desc: 'Votre carte fidélité boucherie', message: 'Votre avantage boucherie est disponible.', banner: '/banner-templates/template-03.png' },
  { id: 'sport', name: 'Sport, coaching', badge: 'SP', fond: '#045698', texte: '#ffffff', accent: '#d7f23c', fond2: '#0c4a6e', stamp: '🏆', total: 10, reward: '1 séance offerte', label: 'Client', desc: 'Une séance offerte après 10 passages', message: 'Votre coach vous attend.', banner: '/banner-templates/template-06.png' },
  { id: 'autre', name: 'Autre commerce', badge: 'AU', fond: '#312e81', texte: '#ffffff', accent: '#a5b4fc', fond2: '#4338ca', stamp: '⭐', total: 10, reward: '10 € offerts', label: 'Client', desc: 'Un cadeau après 10 passages', message: 'Votre récompense vous attend.', banner: '/banner-templates/commerce-carte.png' },
];

export type CardColors = { fond: string; texte: string; accent: string };

/** Images proposées. `voile` assombrit les plus claires : les tampons vides sont blancs. */
export const BANNERS: Array<{ src: string; name: string; fond: string; accent: string; voile?: number }> = [
  ...CARD_PRESETS.map(({ banner, name, fond, accent }) => ({ src: banner, name, fond, accent })),
  { src: '/banner-templates/template-13.png', name: 'Burger', fond: '#b8301f', accent: '#ffd166' },
  { src: '/banner-templates/template-14.png', name: 'Pâtes', fond: '#2f5953', accent: '#f6c65b' },
  { src: '/banner-templates/template-19.png', name: 'Cuisine asiatique', fond: '#fff4e0', accent: '#b3401f', voile: 30 },
  { src: '/banner-templates/template-15.png', name: 'Couverts', fond: '#f1e7d5', accent: '#9a4f3c', voile: 25 },
  { src: '/banner-templates/template-16.png', name: 'Boissons', fond: '#0b4a6b', accent: '#ffd54a' },
  { src: '/banner-templates/template-05.png', name: 'Cookies', fond: '#4a2a20', accent: '#f0b429', voile: 20 },
  { src: '/banner-templates/template-04.png', name: 'Gerberas', fond: '#0b2132', accent: '#ff6fae' },
  { src: '/banner-templates/template-20.png', name: 'Soin du visage', fond: '#fde8d4', accent: '#b0566a', voile: 25 },
  { src: '/banner-templates/template-10.png', name: 'Musculation', fond: '#12121a', accent: '#3aa0ff' },
  { src: '/banner-templates/template-09.png', name: 'Football', fond: '#16240d', accent: '#8ee04e' },
  { src: '/banner-templates/template-07.png', name: 'Ski', fond: '#1f2937', accent: '#7dd3fc' },
  { src: '/banner-templates/template-08.png', name: 'Montagne', fond: '#1e3a52', accent: '#8fd0ff' },
];

export const COLOR_CHOICES: Array<CardColors & { name: string }> = [
  { name: 'Noir', fond: '#1d1f1e', texte: '#f8fafc', accent: '#e7c27d' },
  { name: 'Bleu nuit', fond: '#0f172a', texte: '#ffffff', accent: '#38bdf8' },
  { name: 'Bleu', fond: '#045698', texte: '#ffffff', accent: '#d7f23c' },
  { name: 'Violet', fond: '#312e81', texte: '#ffffff', accent: '#a5b4fc' },
  { name: 'Vert', fond: '#064e3b', texte: '#ffffff', accent: '#34d399' },
  { name: 'Bordeaux', fond: '#590306', texte: '#ffffff', accent: '#fc851d' },
  { name: 'Rouge', fond: '#a61b1b', texte: '#ffffff', accent: '#fde047' },
  { name: 'Rose', fond: '#fce7f3', texte: '#701a42', accent: '#be185d' },
  { name: 'Crème', fond: '#f3e4d3', texte: '#4a250c', accent: '#7a451d' },
  { name: 'Blanc', fond: '#ffffff', texte: '#0f172a', accent: '#2563eb' },
];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** Texte et intitulés lisibles sur n'importe quelle couleur de fond. */
export function colorsFrom(fond: string): CardColors {
  const texte = contrast(fond, '#ffffff') >= contrast(fond, '#111827') ? '#ffffff' : '#111827';
  // On rapproche la couleur de fond du texte, juste assez pour qu'elle se lise.
  const mix = (part: number) => `#${[1, 3, 5].map((i) => {
    const from = parseInt(fond.slice(i, i + 2), 16);
    return Math.round(from + (parseInt(texte.slice(i, i + 2), 16) - from) * part).toString(16).padStart(2, '0');
  }).join('')}`;
  let part = 0.5;
  while (part < 1 && contrast(fond, mix(part)) < 3.2) part += 0.05;
  return { fond, texte, accent: mix(Math.min(1, part)) };
}

export const WELCOME_MESSAGE = 'Bienvenue, créez votre carte fidélité en 10 secondes.';
export const SUCCESS_MESSAGE = 'Votre carte est prête, montrez-la à chaque passage.';
