import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { designOf, firstCardPayload, isPhoto, parseFirstCard, type FirstCard } from '../../src/lib/first-card';
import { getPublicSiteUrl } from '../utils/public-site-url';
import { generateApplePass, getPublicApiUrl, pushApplePassUpdate } from './apple-wallet';
import { googleTrialSaveUrl, updateGoogleTrialCard, type GoogleTrialCard } from './google-wallet';
import { applyProgressIncrement } from './loyalty-progress';
import { buildVisitMessage, type VisitMessage } from './visit-notification';

/**
 * Carte d'essai d'un commerçant qui n'a pas encore de compte.
 * Elle reste en mémoire : rien n'entre dans la base, et un redémarrage du serveur l'efface.
 */
export type TrialCard = {
  id: string;
  /** Mot de passe de l'iPhone pour demander la mise à jour de la carte. */
  token: string;
  carte: FirstCard;
  /** Logo affiché : le sien, ou les initiales de son commerce. */
  logo: Buffer;
  photo: Buffer | null;
  tampons: number;
  recompenses: number;
  ajouts: number;
  /** Appareils Apple qui ont ajouté la carte. */
  appareils: Map<string, { pushToken: string; passType: string }>;
  google: boolean;
  modifiee: number;
  expire: number;
};

export const TRIAL_DURATION_MS = 24 * 60 * 60 * 1000;
export const MAX_TRIAL_STAMPS = 30;
const MAX_TRIALS = 200;
const MAX_DEVICES = 5;
const trials = new Map<string, TrialCard>();

export function getTrial(id: string): TrialCard | null {
  const trial = trials.get(id);
  if (!trial) return null;
  if (Date.now() < trial.expire) return trial;
  trials.delete(id);
  return null;
}

export function trialsOnDevice(device: string): TrialCard[] {
  return [...trials.keys()].map(getTrial).filter((trial): trial is TrialCard => Boolean(trial?.appareils.has(device)));
}

/** Refait l'image à la bonne taille : rien de ce qui est envoyé n'est redistribué tel quel. */
async function readImage(dataUrl: unknown, format: 'png' | 'jpeg'): Promise<Buffer | null> {
  const match = typeof dataUrl === 'string' && dataUrl.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)$/);
  if (!match || match[1] !== format) return null;
  try {
    const image = sharp(Buffer.from(match[2], 'base64'), { limitInputPixels: 1024 * 1024 });
    if ((await image.metadata()).format !== format) return null;
    return format === 'png'
      ? await image.resize(320, 320, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
      : await image.resize(750, 246, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer();
  } catch {
    return null;
  }
}

const dataUrl = (image: Buffer, format: 'png' | 'jpeg') => `data:image/${format};base64,${image.toString('base64')}`;

/** Renvoie null si la carte est incomplète ou une image illisible. */
export async function createTrial(rawCarte: unknown, rawLogo: unknown): Promise<TrialCard | null> {
  const carte = parseFirstCard(JSON.stringify({ date: Date.now(), carte: rawCarte }));
  if (!carte?.pret || carte.designer) return null;
  const logo = await readImage(rawLogo, 'png');
  const photo = isPhoto(carte.banniere) ? await readImage(carte.banniere, 'jpeg') : null;
  if (!logo || (isPhoto(carte.banniere) && !photo)) return null;

  for (const id of trials.keys()) getTrial(id);
  while (trials.size >= MAX_TRIALS) trials.delete(trials.keys().next().value!);
  const now = Date.now();
  const trial: TrialCard = {
    id: randomUUID(),
    token: randomUUID(),
    carte: { ...carte, logo: carte.logo && dataUrl(logo, 'png'), banniere: photo ? dataUrl(photo, 'jpeg') : carte.banniere },
    logo, photo,
    tampons: 0, recompenses: 0, ajouts: 0,
    appareils: new Map(), google: false,
    modifiee: now, expire: now + TRIAL_DURATION_MS,
  };
  trials.set(trial.id, trial);
  return trial;
}

function wallet(trial: TrialCard) {
  const { carte } = trial;
  const photo = trial.photo && dataUrl(trial.photo, 'jpeg');
  return {
    carte: {
      ...firstCardPayload(carte, getPublicSiteUrl(), dataUrl(trial.logo, 'png'), photo),
      type: 'tampons' as const,
      id: `essai-${trial.id}`,
      points_recompense: 100,
      commerces: { nom: carte.nom, logo_url: null, latitude: null, longitude: null, rayon_geo: 0 },
    },
    client: {
      id: trial.id,
      // Le même prénom que sur l'aperçu du site.
      nom: 'Marie',
      wallet_code: `ESSAI-${trial.id.slice(0, 8).toUpperCase()}`,
      apple_auth_token: trial.token,
      points_actuels: 0,
      tampons_actuels: trial.tampons,
      recompenses_obtenues: trial.recompenses,
    },
  };
}

export function trialApplePass(trial: TrialCard): Promise<Buffer> {
  const { carte, client } = wallet(trial);
  const api = getPublicApiUrl();
  return generateApplePass(carte, client, null, false, {
    expiresAt: new Date(trial.expire),
    webServiceUrl: api && `${api}/api/essai/apple`,
  });
}

function googleCard(trial: TrialCard): GoogleTrialCard {
  const { fond, banner } = designOf(trial.carte);
  const images = `${getPublicApiUrl()}/api/essai/${trial.id}`;
  return {
    id: trial.id, nom: trial.carte.nom, recompense: trial.carte.recompense, total: trial.carte.total,
    tampons: trial.tampons, recompenses: trial.recompenses, fond,
    logoUrl: `${images}/logo.png`,
    banniereUrl: trial.photo ? `${images}/banniere.jpg` : banner && new URL(banner, getPublicSiteUrl()).toString(),
    code: wallet(trial).client.wallet_code,
    expiresAt: new Date(trial.expire),
  };
}

export function trialGoogleUrl(trial: TrialCard): string {
  const url = googleTrialSaveUrl(googleCard(trial));
  trial.google = true;
  return url;
}

export function registerDevice(trial: TrialCard, device: string, pushToken: string, passType: string): boolean {
  // Le jeton finit dans l'adresse appelée chez Apple.
  if (!/^[0-9a-f]{32,200}$/i.test(pushToken) || passType !== process.env.APPLE_PASS_TYPE_ID) return false;
  if (!trial.appareils.has(device) && trial.appareils.size >= MAX_DEVICES) return false;
  trial.appareils.set(device, { pushToken, passType });
  return true;
}

/** Ajoute un tampon comme en caisse, puis prévient les téléphones. Null quand l'essai est épuisé. */
export async function stampTrial(trial: TrialCard): Promise<{ message: VisitMessage; prevenu: boolean } | null> {
  if (trial.ajouts >= MAX_TRIAL_STAMPS) return null;
  const { carte, client } = wallet(trial);
  const progress = applyProgressIncrement(carte, client, 1);
  trial.ajouts += 1;
  trial.tampons = progress.newTampons;
  trial.recompenses = progress.recompensesObtenues;
  // Les dates échangées avec l'iPhone s'arrêtent à la seconde.
  trial.modifiee = Math.max(Date.now(), trial.modifiee + 1000);
  const message = buildVisitMessage(carte, client, wallet(trial).client, { kind: 'ajout', valeur: 1 });

  const sent = await Promise.allSettled([
    ...[...trial.appareils.values()].map(({ pushToken, passType }) => pushApplePassUpdate(pushToken, passType).then(() => true)),
    ...(trial.google ? [updateGoogleTrialCard(googleCard(trial), message)] : []),
  ]);
  for (const result of sent) if (result.status === 'rejected') console.error('[essai] téléphone non prévenu', result.reason);
  return { message, prevenu: sent.some((result) => result.status === 'fulfilled' && result.value) };
}
