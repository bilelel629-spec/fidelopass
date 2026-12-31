/** Vrai dans l'application iPhone / Android, qui affiche ces pages et pose ce repère. */
export const isNativeApp = () => document.documentElement.dataset.fidelopassApp === 'true';
