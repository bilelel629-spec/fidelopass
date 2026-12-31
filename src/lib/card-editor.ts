/** Comportement des réglages de carte (src/components/CardEditor.astro), commun à la page de création et à « Ma carte ». */
import { isMotif, MOTIF_THEMES, THEME_FOR_METIER } from './card-motifs';
import { colorsFrom, contrast, logoPalettes, type CardColors } from './card-presets';
import {
  cardPreviewHtml, designOf, isPhoto, logoColors, motifOf, previewOf, readBanner, readLogo, svgUrl, type FirstCard,
} from './first-card';

type Options = {
  /** Carte déjà enregistrée : on peut revenir à ses couleurs et à sa bannière. */
  saved?: FirstCard;
  onChange: (carte: FirstCard) => void;
  preview?: (carte: FirstCard) => string;
};

export function createCardEditor(initial: FirstCard, { saved, onChange, preview = (carte) => cardPreviewHtml(previewOf(carte)) }: Options) {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const nom = byId<HTMLInputElement>('carte-nom');
  const recompense = byId<HTMLInputElement>('carte-recompense');
  const logo = byId<HTMLInputElement>('carte-logo');
  const photo = byId<HTMLInputElement>('carte-photo');
  const voile = byId<HTMLInputElement>('voile');
  const erreur = byId<HTMLParagraphElement>('carte-erreur');
  let carte = initial;
  let theme = '';
  let motifsAffiches = '';
  let logoLu: string | null = null;

  function showError(message = '') {
    erreur.textContent = message;
    erreur.classList.toggle('hidden', !message);
    if (message) erreur.scrollIntoView({ block: 'center' });
  }

  function render() {
    byId('apercu').innerHTML = preview(carte);
    byId('logo-texte').textContent = carte.logo ? 'Changer mon logo' : 'Ajouter mon logo';
    byId('logo-retirer').classList.toggle('hidden', !carte.logo);
    byId('photo-texte').textContent = isPhoto(carte.banniere) ? 'Changer ma photo' : 'Mettre ma photo';
    const design = designOf(carte);
    const { banner, motif } = design;
    const press = (selector: string, chosen: (button: HTMLElement) => boolean) => document.querySelectorAll<HTMLElement>(selector)
      .forEach((button) => button.setAttribute('aria-pressed', String(chosen(button))));
    press('[data-banniere]', (button) => button.dataset.banniere === (banner ?? carte.banniere));
    press('[data-theme]', (button) => button.dataset.theme === theme);
    press('[data-style]', (button) => banner === `motif:${theme}:${button.dataset.style}`);
    press('[data-tampon]', (button) => button.dataset.tampon === design.stamp);
    press('[data-total]', (button) => Number(button.dataset.total) === carte.total);
    press('[data-palette]', (button) => Boolean(carte.couleurs) && button.dataset.palette === paletteKey(design));
    const origine = saved?.couleurs ?? null;
    press('#couleurs-auto', () => (origine ? paletteKey(origine) === paletteKey(design) : !carte.couleurs));
    byId('couleurs-auto-apercu').replaceWith(paletteSwatch(designOf({ ...carte, couleurs: origine }), 'couleurs-auto-apercu'));
    document.querySelectorAll<HTMLInputElement>('[data-couleur]').forEach((input) => { input.value = design[input.dataset.couleur as keyof CardColors]; });
    document.querySelectorAll<HTMLInputElement>('[data-motif-couleur]').forEach((input) => { input.value = motif[input.dataset.motifCouleur as keyof typeof motif]; });
    byId('reglages-motif').classList.toggle('hidden', !isMotif(banner));
    byId('motif-auto').classList.toggle('hidden', !carte.motif);
    byId('reglages-voile').classList.toggle('hidden', !banner);
    voile.value = String(design.voile);
    const flou = contrast(design.fond, design.texte) < 3 ? 'Le texte se lit mal sur ce fond.'
      : contrast(design.fond, design.accent) < 2 ? 'La couleur secondaire se voit mal sur ce fond.' : '';
    byId('lisible-texte').textContent = flou;
    byId('lisible').classList.toggle('hidden', !flou);
    byId('lisible').classList.toggle('flex', Boolean(flou));
    renderMotifs();
    renderLogoColors();
    // Sur téléphone, les onglets restent accrochés sous la carte.
    const haut = byId('haut');
    byId('onglets').style.top = `${(parseFloat(getComputedStyle(haut).top) || 0) + haut.offsetHeight}px`;
  }

  const paletteKey = ({ fond, texte, accent }: CardColors) => [fond, texte, accent].join();
  function paletteSwatch({ fond, texte, accent }: CardColors, id = '') {
    const swatch = document.createElement('span');
    swatch.id = id;
    swatch.className = 'flex h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 text-sm font-extrabold';
    swatch.style.cssText = `background:${fond};color:${texte}`;
    swatch.append('Aa');
    const dot = document.createElement('span');
    dot.className = 'h-4 w-4 rounded-full';
    dot.style.background = accent;
    swatch.append(dot);
    return swatch;
  }

  /** Redessine les vignettes de bannière avec les couleurs du moment. */
  function renderMotifs() {
    const { motif } = designOf(carte);
    const key = [theme, motif.fond, motif.dessin].join();
    if (key === motifsAffiches || !byId('form-carte').offsetParent) return;
    motifsAffiches = key;
    document.querySelectorAll<HTMLElement>('[data-style], [data-motif]').forEach((button) => {
      const banniere = button.dataset.banniere ?? `motif:${theme}:${button.dataset.style}`;
      button.querySelector('img')!.src = svgUrl(motifOf({ ...carte, banniere })!);
    });
  }

  /** Palettes tirées du logo, recalculées seulement quand il change. */
  async function renderLogoColors() {
    if (carte.logo === logoLu) return;
    const lu = carte.logo;
    logoLu = lu;
    const palettes = lu ? logoPalettes(await logoColors(lu).catch(() => [])) : [];
    if (logoLu !== lu) return;
    byId('palettes-logo').classList.toggle('hidden', !palettes.length);
    byId('logo-couleurs').classList.toggle('hidden', !palettes.length);
    byId('palettes-logo-liste').replaceChildren(...palettes.map((couleurs) => {
      const button = byId('couleurs-auto').cloneNode() as HTMLButtonElement;
      button.removeAttribute('id');
      button.dataset.palette = paletteKey(couleurs);
      button.setAttribute('aria-label', 'Couleurs de votre logo');
      button.setAttribute('aria-pressed', String(Boolean(carte.couleurs) && paletteKey(designOf(carte)) === paletteKey(couleurs)));
      button.append(paletteSwatch(couleurs));
      return button;
    }));
  }

  function update(change: Partial<FirstCard>) {
    carte = { ...carte, ...change };
    render();
    onChange(carte);
  }

  /** Affiche la carte dans les réglages, une fois ceux-ci visibles. */
  function open() {
    nom.value = carte.nom;
    recompense.value = carte.recompense;
    const { banner } = designOf(carte);
    const dessin = isMotif(banner) ? banner.split(':')[1] : '';
    theme = MOTIF_THEMES.some(({ id }) => id === dessin) ? dessin : THEME_FOR_METIER[carte.metier] ?? 'boutique';
    const actuelle = byId('banniere-actuelle');
    const envoyee = saved?.banniere?.startsWith('http') ? saved.banniere : '';
    actuelle.dataset.banniere = envoyee;
    actuelle.classList.toggle('hidden', !envoyee);
    if (envoyee) actuelle.querySelector('img')!.src = envoyee;
    openSource(banner?.startsWith('http') || isPhoto(banner) ? 'photo' : isMotif(banner) || !banner ? 'motifs' : 'images');
    render();
  }

  nom.addEventListener('input', () => update({ nom: nom.value }));
  recompense.addEventListener('input', () => update({ recompense: recompense.value }));
  logo.addEventListener('change', async () => {
    const file = logo.files?.[0];
    logo.value = '';
    if (!file) return;
    showError();
    try {
      update({ logo: await readLogo(file) });
    } catch {
      showError('Cette image ne peut pas être lue. Essayez avec une photo JPG ou PNG.');
    }
  });
  byId('logo-retirer').addEventListener('click', () => update({ logo: null }));
  photo.addEventListener('change', async () => {
    const file = photo.files?.[0];
    photo.value = '';
    if (!file) return;
    showError();
    try {
      update(await readBanner(file));
    } catch {
      showError('Cette image ne peut pas être lue. Essayez avec une photo JPG ou PNG.');
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-onglet]').forEach((tab) => tab.addEventListener('click', () => openPanel(tab.dataset.onglet!)));
  function openPanel(id: string) {
    document.querySelectorAll<HTMLElement>('[data-onglet]').forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.onglet === id)));
    document.querySelectorAll<HTMLElement>('[data-panneau]').forEach((panel) => panel.classList.toggle('hidden', panel.dataset.panneau !== id));
  }
  function openSource(id: string) {
    document.querySelectorAll<HTMLElement>('[data-source]').forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.source === id)));
    document.querySelectorAll<HTMLElement>('[data-choix-source]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.choixSource !== id);
      if (panel.dataset.choixSource === 'images') panel.classList.toggle('grid', id === 'images');
    });
  }
  const onClick = (selector: string, action: (data: DOMStringMap) => void) => document.querySelectorAll<HTMLElement>(selector)
    .forEach((button) => button.addEventListener('click', () => action(button.dataset)));
  onClick('[data-source]', ({ source }) => {
    openSource(source!);
    if (source === 'motifs') document.querySelector('[data-theme][aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
  onClick('[data-banniere]', ({ banniere }) => update(saved && banniere === saved.banniere
    ? { banniere, motif: saved.motif, voile: saved.voile }
    : { banniere: banniere!, voile: null }));
  onClick('[data-theme]', (data) => {
    theme = data.theme!;
    const { banner } = designOf(carte);
    const [, actuel, style] = isMotif(banner) ? banner.split(':') : [];
    update({ banniere: `motif:${theme}:${actuel && actuel !== 'abstrait' ? style : 'grands'}`, voile: null });
  });
  onClick('[data-style]', ({ style }) => update({ banniere: `motif:${theme}:${style}`, voile: null }));
  onClick('[data-tampon]', ({ tampon }) => update({ tampon: tampon! }));
  onClick('[data-total]', (data) => update({ total: Number(data.total) }));
  byId('form-carte').addEventListener('click', (event) => {
    const palette = (event.target as HTMLElement).closest<HTMLElement>('[data-palette]')?.dataset.palette;
    if (!palette) return;
    const [fond, texte, accent] = palette.split(',');
    update({ couleurs: { fond, texte, accent } });
  });
  byId('couleurs-auto').addEventListener('click', () => update({ couleurs: saved?.couleurs ?? null }));
  document.querySelectorAll<HTMLInputElement>('[data-couleur]').forEach((input) => input.addEventListener('input', () => {
    const { fond, texte, accent } = designOf(carte);
    update({ couleurs: { fond, texte, accent, [input.dataset.couleur!]: input.value } });
  }));
  function fixColors() {
    const { fond, texte, accent } = designOf(carte);
    const lisibles = colorsFrom(fond);
    update({ couleurs: { fond, texte: contrast(fond, texte) < 3 ? lisibles.texte : texte, accent: contrast(fond, accent) < 2 ? lisibles.accent : accent } });
  }
  byId('lisible-corriger').addEventListener('click', fixColors);
  // Une fois le fond choisi, le reste s'adapte seulement s'il ne se lit plus.
  document.querySelector('[data-couleur=fond]')!.addEventListener('change', fixColors);
  document.querySelectorAll<HTMLInputElement>('[data-motif-couleur]').forEach((input) => input.addEventListener('input', () => {
    update({ motif: { ...designOf(carte).motif, [input.dataset.motifCouleur!]: input.value } });
  }));
  byId('motif-auto').addEventListener('click', () => update({ motif: null }));
  voile.addEventListener('input', () => update({ voile: Number(voile.value) }));
  byId('logo-couleurs').addEventListener('click', () => openPanel('couleurs'));

  /** Vérifie les deux champs obligatoires et nettoie les espaces. */
  function check(cadeauObligatoire = true): boolean {
    showError();
    const manque = nom.value.trim().length < 2 ? { champ: nom, texte: 'Indiquez le nom de votre commerce.' }
      : cadeauObligatoire && !recompense.value.trim() ? { champ: recompense, texte: 'Indiquez le cadeau offert à vos clients.' } : null;
    if (manque) {
      openPanel('infos');
      showError(manque.texte);
      manque.champ.focus();
      return false;
    }
    carte = { ...carte, nom: nom.value.trim(), recompense: recompense.value.trim() };
    return true;
  }

  return { get carte() { return carte; }, update, render, open, openPanel, check, showError };
}
