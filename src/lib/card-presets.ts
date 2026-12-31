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

export const WELCOME_MESSAGE = 'Bienvenue, créez votre carte fidélité en 10 secondes.';
export const SUCCESS_MESSAGE = 'Votre carte est prête, montrez-la à chaque passage.';
