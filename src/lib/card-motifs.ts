/** Bannières dessinées aux couleurs du commerçant. Chaque thème existe dans tous les styles. */

const W = 750;
const H = 246;
const c = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const p = (d: string) => `<path d="${d}"/>`;

/** Dessins au trait, dans un carré de 48. */
export const MOTIF_THEMES: Array<{ id: string; name: string; draw: string }> = [
  { id: 'couverts', name: 'Restaurant', draw: p('M12 6v11a6 6 0 0 0 12 0V6M18 6v37M36 6c-6 3-8 12-8 20h8M36 6v37') },
  { id: 'cafe', name: 'Café', draw: p('M8 18h26v10a12 12 0 0 1-12 12h-2A12 12 0 0 1 8 28zM34 21h3a5 5 0 0 1 0 11h-4M16 6c-2 3 2 4 0 7M25 6c-2 3 2 4 0 7M6 45h30') },
  { id: 'pizza', name: 'Pizza', draw: p('M24 45 5 12c12-8 26-8 38 0zM9 18c9-5 21-5 30 0') + c(20, 25, 3) + c(30, 24, 2.5) + c(24, 34, 2.5) },
  { id: 'burger', name: 'Burger', draw: p('M7 20c0-9 7-13 17-13s17 4 17 13zM5 27c4 4 6-1 10 1s6 2 9 0 6-2 9 0 6 3 10-1M7 33h34v2a6 6 0 0 1-6 6H13a6 6 0 0 1-6-6zM17 13h1M25 12h1M32 15h1') },
  { id: 'asie', name: 'Asiatique', draw: p('M5 23h38c0 10-6 18-14 20H19C11 41 5 33 5 23zM17 23 30 4M25 23 39 7') },
  { id: 'poisson', name: 'Poisson', draw: p('M4 24c8-14 23-14 31 0-8 14-23 14-31 0zM35 24l9-9v18zM23 16c3 5 3 11 0 16') + c(13, 22, 1.5) },
  { id: 'pain', name: 'Boulangerie', draw: p('M5 23c0-8 9-12 19-12s19 4 19 12c0 3-2 5-5 5v11H10V28c-3 0-5-2-5-5zM16 18l3 6M24 17l3 6M32 18l3 6') },
  { id: 'gateau', name: 'Pâtisserie', draw: p('M11 26h26l-4 18H15zM11 26a6 6 0 0 1 1-11 12 12 0 0 1 24 0 6 6 0 0 1 1 11M20 31l1 8M28 31l-1 8') + c(24, 5, 2) },
  { id: 'glace', name: 'Glacier', draw: p('M13 22 24 46l11-24zM12 22a12 12 0 1 1 24 0zM18 32l9-10M22 40l10-12') },
  { id: 'fruits', name: 'Primeur', draw: p('M24 15c-4-4-17-4-17 8 0 10 7 20 12 20 2 0 3-1 5-1s3 1 5 1c5 0 12-10 12-20 0-12-13-12-17-8zM24 15c0-5 2-8 7-10') },
  { id: 'viande', name: 'Boucherie', draw: p('M9 14c8-9 27-8 32 4 4 10-5 13-11 15s-8 10-16 9S2 24 9 14zM15 33c5 0 7-5 13-7') + c(19, 19, 4) },
  { id: 'vin', name: 'Vin', draw: p('M14 5h20c1 12-3 21-10 21S13 17 14 5zM24 26v17M15 43h18M15 14h18') },
  { id: 'biere', name: 'Bar', draw: p('M10 17h22v23a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3zM32 22h5a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-5M10 17a5 5 0 0 1 2-9 8 8 0 0 1 13-2 6 6 0 0 1 7 11M17 24v12M25 24v12') },
  { id: 'jus', name: 'Boissons', draw: p('M11 15h24l-3 29H14zM23 15l4-11h8M12 25h22') + c(20, 33, 2) + c(27, 36, 2) },
  { id: 'coiffure', name: 'Coiffure', draw: c(13, 37, 6) + c(35, 37, 6) + p('M16 32 34 5M32 32 14 5') },
  { id: 'beaute', name: 'Beauté', draw: p('M24 41c-10-5-10-19 0-32 10 13 10 27 0 32zM24 41C12 43 4 35 4 24c7 0 12 3 14 7M24 41c12 2 20-6 20-17-7 0-12 3-14 7') },
  { id: 'ongles', name: 'Ongles', draw: p('M19 4h10v16H19zM14 24h20a3 3 0 0 1 3 3v13a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V27a3 3 0 0 1 3-3zM20 20v4M28 20v4M17 34h14') },
  { id: 'fleurs', name: 'Fleurs', draw: c(24, 17, 4) + c(24, 8, 5) + c(33, 14, 5) + c(30, 24, 5) + c(18, 24, 5) + c(15, 14, 5) + p('M24 30v15M24 41c-7 0-10-3-11-8 7 0 10 3 11 8') },
  { id: 'musculation', name: 'Fitness', draw: p('M16 24h16M10 13h6v22h-6zM32 13h6v22h-6zM4 19h6v10H4zM38 19h6v10h-6z') },
  { id: 'ballon', name: 'Football', draw: c(24, 24, 19) + p('M24 15l9 6-3 11H18l-3-11zM24 5v10M42 19l-9 2M36 39l-6-7M12 39l6-7M6 19l9 2') },
  { id: 'animaux', name: 'Animaux', draw: '<ellipse cx="10" cy="21" rx="4" ry="5.5"/><ellipse cx="19" cy="11" rx="4" ry="5.5"/><ellipse cx="30" cy="11" rx="4" ry="5.5"/><ellipse cx="39" cy="21" rx="4" ry="5.5"/>' + p('M24.5 22c7 0 13 9 13 14 0 7-7 7-13 5-6 2-13 2-13-5 0-5 6-14 13-14z') },
  { id: 'mode', name: 'Mode', draw: p('M17 6 4 14l5 10 6-3v22h18V21l6 3 5-10-13-8c-2 6-12 6-14 0z') },
  { id: 'boutique', name: 'Boutique', draw: p('M9 16h30l3 28H6zM16 21v-7a8 8 0 0 1 16 0v7') },
  { id: 'bijoux', name: 'Bijoux', draw: p('M14 7h20l10 12-20 24L4 19zM4 19h40M24 43l-8-24 6-12M24 43l8-24-6-12') },
  { id: 'lunettes', name: 'Optique', draw: c(13, 27, 9) + c(35, 27, 9) + p('M22 26c1-2 3-2 4 0M4 25l5-14M44 25l-5-14') },
  { id: 'livres', name: 'Librairie', draw: p('M24 12C19 7 11 7 4 9v31c7-2 15-2 20 3 5-5 13-5 20-3V9c-7-2-15-2-20 3zM24 12v31') },
  { id: 'jeux', name: 'Jeux', draw: p('M14 13h20c7 0 10 10 10 19 0 7-6 8-9 2l-2-4H15l-2 4c-3 6-9 5-9-2 0-9 3-19 10-19zM15 18v8M11 22h8') + c(31, 20, 1.5) + c(35, 24, 1.5) },
  { id: 'auto', name: 'Auto', draw: p('M5 34v-9l5-2 4-11h20l4 11 5 2v9zM10 23h28M6 34v5h6v-5M36 34v5h6v-5') + c(13, 28.5, 2) + c(35, 28.5, 2) },
  { id: 'maison', name: 'Maison', draw: p('M5 23 24 6l19 17M10 19v24h28V19M19 43V30h10v13') },
  { id: 'coeur', name: 'Cœurs', draw: p('M24 43C8 32 4 24 5 16 7 5 20 4 24 14 28 4 41 5 43 16c1 8-3 16-19 27z') },
  { id: 'etoile', name: 'Étoiles', draw: p('M24 4l6 13 14 2-10 10 3 14-13-7-13 7 3-14L4 19l14-2z') },
  { id: 'cadeau', name: 'Cadeaux', draw: p('M6 17h36v8H6zM10 25h28v18H10zM24 17v26M24 17c-4 0-13-2-10-8 3-5 10 2 10 8zM24 17c4 0 13-2 10-8-3-5-10 2-10 8z') },
];

export const MOTIF_STYLES = ['grands', 'semis', 'badges', 'vague', 'pan', 'frise'] as const;
export const ABSTRACT_STYLES = ['degrade', 'vagues', 'bulles', 'rayures', 'confettis', 'points', 'collines', 'soleil', 'losanges', 'arches', 'eclats', 'coins'] as const;
const PREFIX = 'motif:';
export const MOTIF_IDS = [
  ...MOTIF_THEMES.flatMap(({ id }) => MOTIF_STYLES.map((style) => `${PREFIX}${id}:${style}`)),
  ...ABSTRACT_STYLES.map((style) => `${PREFIX}abstrait:${style}`),
];

/** Thème proposé d'abord, selon le métier choisi. */
export const THEME_FOR_METIER: Record<string, string> = {
  restaurant: 'couverts', cafe: 'cafe', pizzeria: 'pizza', snack: 'burger', patisserie: 'gateau', coiffeur: 'coiffure',
  beaute: 'beaute', ongles: 'ongles', fleuriste: 'fleurs', boucherie: 'viande', sport: 'musculation', autre: 'boutique',
};

export const isMotif = (banniere: string | null): banniere is string => typeof banniere === 'string' && banniere.startsWith(PREFIX);

type Place = [x: number, y: number, size: number, angle: number];

function icons(draw: string, places: Place[], color: string, opacity: number, width = 2.2) {
  return `<g fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${
    places.map(([x, y, size, angle]) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${size / 48}) translate(-24 -24)">${draw}</g>`).join('')}</g>`;
}

/** Suite de nombres toujours identique : le même motif donne toujours la même image. */
function sequence(seed: number) {
  let value = seed;
  return () => { value = (value * 16807) % 2147483647; return value / 2147483647; };
}

const THEMED: Record<(typeof MOTIF_STYLES)[number], (draw: string, back: string, ink: string) => string> = {
  grands: (draw, _back, ink) => `<g fill="${ink}" opacity=".16">${c(70, 150, 150)}${c(700, 70, 140)}</g>`
    + icons(draw, [[88, 126, 170, -14], [664, 122, 170, 14]], ink, 0.95),
  semis: (draw, _back, ink) => {
    const places: Place[] = [];
    for (let row = 0; row < 4; row += 1) for (let col = 0; col < 11; col += 1) places.push([20 + col * 74 + (row % 2) * 37, 28 + row * 64, 38, ((row * 5 + col * 7) % 5) * 14 - 28]);
    const side = ([x]: Place) => x < 185 || x > 565;
    return icons(draw, places.filter(side), ink, 0.7) + icons(draw, places.filter((place) => !side(place)), ink, 0.13);
  },
  badges: (draw, back, ink) => {
    const places: Place[] = [[62, 70, 70, -10], [140, 176, 54, 12], [40, 196, 34, 0], [688, 176, 70, 10], [612, 70, 54, -12], [712, 52, 34, 0]];
    return `<g fill="${ink}">${places.map(([x, y, size]) => c(x, y, size * 0.75)).join('')}</g>${icons(draw, places, back, 1, 2.6)}`;
  },
  vague: (draw, back, ink) => `<path d="M0 168C120 110 210 230 375 206S620 120 750 176V246H0z" fill="${ink}" opacity=".32"/><path d="M0 204c140-44 250 34 390 16s230-60 360-22v48H0z" fill="${ink}"/>`
    + icons(draw, [[70, 80, 92, -12], [680, 84, 92, 12]], ink, 1) + icons(draw, [[170, 222, 30, 0], [560, 218, 30, 0], [40, 226, 26, 0], [706, 224, 26, 0]], back, 0.9),
  pan: (draw, back, ink) => `<path d="M0 0h148l-36 246H0z" fill="${ink}"/><path d="M160 0h10l-36 246h-10zM750 150v96H640z" fill="${ink}" opacity=".5"/>`
    + icons(draw, [[64, 123, 98, -8]], back, 1) + icons(draw, [[672, 70, 88, 12]], ink, 0.85),
  frise: (draw, _back, ink) => {
    const row = (y: number, shift: number): Place[] => Array.from({ length: 14 }, (_, i) => [shift + i * 58, y, 32, i % 2 ? 10 : -10]);
    return icons(draw, [...row(26, 0), ...row(220, 26)], ink, 0.85) + `<path d="M0 54h750M0 192h750" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>`;
  },
};

const ABSTRACT: Record<(typeof ABSTRACT_STYLES)[number], (ink: string) => string> = {
  degrade: (ink) => `<defs><linearGradient id="d" x1="0" y1="0" x2="1" y2="1"><stop offset=".25" stop-color="${ink}" stop-opacity="0"/><stop offset="1" stop-color="${ink}" stop-opacity=".85"/></linearGradient></defs><path d="M0 0h750v246H0z" fill="url(#d)"/>`,
  vagues: (ink) => `<g fill="none" stroke="${ink}" stroke-width="5">${Array.from({ length: 9 }, (_, i) => `<path opacity="${0.18 + i * 0.07}" d="M-20 ${10 + i * 30}c90-46 160 46 260 0s170 46 270 0 170 46 270 0"/>`).join('')}</g>`,
  bulles: (ink) => { const next = sequence(41); return `<g fill="${ink}">${Array.from({ length: 34 }, (_, i) => `<circle cx="${Math.round(i % 2 ? next() * 210 : 540 + next() * 210)}" cy="${Math.round(next() * 246)}" r="${Math.round(5 + next() * 34)}" opacity="${(0.12 + next() * 0.5).toFixed(2)}"/>`).join('')}</g>`; },
  rayures: (ink) => `<g fill="${ink}">${Array.from({ length: 13 }, (_, i) => `<path opacity="${i < 4 || i > 8 ? 0.55 : 0.14}" d="M${i * 66 - 40} 246 ${i * 66 + 40} 0h26l-80 246z"/>`).join('')}</g>`,
  confettis: (ink) => { const next = sequence(97); return `<g fill="${ink}">${Array.from({ length: 80 }, (_, i) => { const x = Math.round(next() * 750); const y = Math.round(next() * 246); return `<rect x="${x}" y="${y}" width="${i % 3 ? 16 : 8}" height="${i % 3 ? 6 : 8}" rx="${i % 3 ? 3 : 4}" transform="rotate(${Math.round(next() * 180)} ${x} ${y})" opacity="${x > 190 && x < 560 ? 0.16 : 0.85}"/>`; }).join('')}</g>`; },
  points: (ink) => `<g fill="${ink}">${Array.from({ length: 7 * 20 }, (_, i) => { const x = (i % 20) * 39 + 5; const away = Math.abs(x - 375) / 375; return `<circle cx="${x}" cy="${Math.floor(i / 20) * 38 + 9}" r="${(2 + away * 9).toFixed(1)}" opacity="${(0.12 + away * 0.7).toFixed(2)}"/>`; }).join('')}</g>`,
  collines: (ink) => `<g fill="${ink}"><path opacity=".25" d="M0 130 110 40l130 110L360 70l150 100L640 50l110 90v106H0z"/><path opacity=".5" d="M0 190 90 110l140 100 130-60 150 70 120-90 120 80v36H0z"/><path d="M0 226c120-30 240 10 375 0s250-26 375 0v20H0z"/></g>`,
  soleil: (ink) => `<g fill="${ink}">${Array.from({ length: 16 }, (_, i) => `<path opacity="${i % 2 ? 0.1 : 0.36}" d="M375 300 ${Math.round(375 + Math.cos((Math.PI * (i + 16)) / 16) * 700)} ${Math.round(300 + Math.sin((Math.PI * (i + 16)) / 16) * 700)} ${Math.round(375 + Math.cos((Math.PI * (i + 17)) / 16) * 700)} ${Math.round(300 + Math.sin((Math.PI * (i + 17)) / 16) * 700)}z"/>`).join('')}</g>`,
  losanges: (ink) => `<g fill="${ink}">${Array.from({ length: 5 * 14 }, (_, i) => { const row = Math.floor(i / 14); const x = (i % 14) * 60 - (row % 2) * 30; return `<path opacity="${x < 160 || x > 560 ? 0.6 : 0.12}" d="M${x} ${row * 60 - 24}l24 30-24 30-24-30z"/>`; }).join('')}</g>`,
  arches: (ink) => `<g fill="none" stroke="${ink}" stroke-width="12">${[30, 60, 90, 120, 150].map((r, i) => `<circle cx="0" cy="246" r="${r}" opacity="${0.95 - i * 0.15}"/><circle cx="750" cy="0" r="${r}" opacity="${0.95 - i * 0.15}"/>`).join('')}</g>`,
  eclats: (ink) => `<g fill="${ink}"><path d="M0 0h170L60 90zM0 246V120l120 126z"/><path opacity=".55" d="M60 90 170 0h70L120 130zM0 120l60-30 60 156z"/><path d="M750 246H580l110-90zM750 0v126L630 0z"/><path opacity=".55" d="M690 156 580 246h-70l120-130zM750 126l-60 30L630 0z"/></g>`,
  coins: (ink) => `<g fill="${ink}"><path d="M0 0h190C190 80 110 70 100 130S40 190 0 200z"/><path opacity=".4" d="M190 0h50c0 110-110 90-120 150S50 230 0 236v-36c40-10 90-10 100-70S190 80 190 0z"/><path d="M750 246H560c0-80 80-70 90-130s60-60 100-70z"/><path opacity=".4" d="M560 246h-50c0-110 110-90 120-150S700 16 750 10v36c-40 10-90 10-100 70s-90 50-90 130z"/></g>`,
};

/** Image SVG complète. `clair` ajoute un cadre au centre : les tampons vides sont blancs. */
export function motifSvg(id: string, back: string, ink: string, clair: boolean): string {
  const [theme, style] = id.slice(PREFIX.length).split(':');
  const draw = MOTIF_THEMES.find((item) => item.id === theme)?.draw;
  const body = draw
    ? THEMED[style as keyof typeof THEMED](draw, back, ink)
    : ABSTRACT[style as keyof typeof ABSTRACT](ink);
  const veil = clair ? `<rect x="140" y="36" width="470" height="174" rx="40" fill="${ink}" fill-opacity=".5"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><path d="M0 0h${W}v${H}H0z" fill="${back}"/>${veil}${body}</svg>`;
}
