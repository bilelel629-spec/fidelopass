/** Essai de la carte sur un téléphone avant de créer un compte (api/routes/trial-card.ts). */
import { firstCardLogo, type FirstCard } from './first-card';

export const TRIAL_API = `${(import.meta.env.PUBLIC_API_URL || 'https://api.fidelopass.com').replace(/\/$/, '')}/api/essai`;

export type TrialProgress = { tampons: number; recompenses: number; ajoutee: boolean; android: boolean };
export type TrialState = TrialProgress & { carte: FirstCard };

export class TrialError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

export async function trialFetch<T>(path = '', options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${TRIAL_API}${path}`, { ...options, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new TrialError('La connexion ne répond pas. Réessayez.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new TrialError(data?.error ?? 'L’essai ne répond pas. Réessayez dans quelques instants.', response.status);
  return data;
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new TrialError('Votre logo ne peut pas être lu.'));
    reader.readAsDataURL(blob);
  });
}

const STARTED_HERE_KEY = 'fidelopass_trial';

/** L'essai a été lancé depuis cet onglet : la carte d'origine y est déjà gardée, avec ses images en pleine qualité. */
export function startedHere(id: string): boolean {
  try { return sessionStorage.getItem(STARTED_HERE_KEY) === id; } catch { return false; }
}

/** Envoie la carte pour 24 heures et renvoie l'identifiant de l'essai. */
export async function startTrial(carte: FirstCard): Promise<string> {
  const logo = await readAsDataUrl(await firstCardLogo(carte));
  const { id } = await trialFetch<{ id: string }>('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Le logo ne part qu'une fois : avec une photo, il pèse lourd.
    body: JSON.stringify({ carte: { ...carte, logo: null }, logo, logo_perso: Boolean(carte.logo) }),
  });
  try { sessionStorage.setItem(STARTED_HERE_KEY, id); } catch { /* la carte de l'essai la remplacera */ }
  return id;
}
