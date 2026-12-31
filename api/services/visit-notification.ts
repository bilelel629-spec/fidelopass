import type { createServiceClient } from '../../src/lib/supabase';
import { countUnit } from '../../src/lib/scan-progress';
import { getPublicSiteUrl } from '../utils/public-site-url';
import {
  getActiveScore, getProgramThreshold, getProgramType, usesMultiplePointRewards, type LoyaltyCarteLike, type LoyaltyClientLike,
} from './loyalty-progress';
import { getNewlyAvailablePointRewards, getPointRewardState } from './point-rewards';
import { sendPersonalizedPushNotifications } from './push';
import { firstName } from './wallet-change-message';

type Balance = LoyaltyClientLike & { nom?: string | null };
type Change = { kind: 'ajout'; valeur: number } | { kind: 'recompense'; recompense?: string | null };
export type VisitMessage = { titre: string; body: string };

/** Coupe par caractère entier : `slice` abîmerait un emoji. */
function short(text: string): string {
  const characters = Array.from(text);
  return characters.length > 80 ? `${characters.slice(0, 79).join('').trimEnd()}…` : text;
}

/**
 * Ce que le client reçoit après un passage, quel que soit le scanner utilisé par le commerçant.
 * « Récompense gagnée » n'est annoncé qu'au passage qui la fait gagner, pas tant qu'elle attend.
 */
export function buildVisitMessage(carte: LoyaltyCarteLike, before: Balance, after: Balance, change: Change): VisitMessage {
  const type = getProgramType(carte);
  const tiers = usesMultiplePointRewards(carte);
  const single = short(carte.recompense_description?.trim() || 'votre récompense');
  const name = firstName(after.nom);
  const thanks = name ? `Merci ${name}` : 'Merci';
  const score = getActiveScore(carte, after);
  const rewards = Math.max(0, after.recompenses_obtenues ?? 0);

  if (change.kind === 'recompense') {
    const left = tiers ? ` Il vous reste ${countUnit(score, 'points')}.` : rewards > 0 ? ` Il vous en reste ${rewards}.` : '';
    return { titre: '✅ Récompense utilisée', body: `${short(change.recompense?.trim() || carte.recompense_description?.trim() || 'Récompense')}.${left} ${thanks}, à bientôt !` };
  }

  const earnedCount = rewards - Math.max(0, before.recompenses_obtenues ?? 0);
  const earned = tiers
    ? getNewlyAvailablePointRewards(before.points_actuels ?? 0, after.points_actuels ?? 0, carte).map((reward) => short(reward.recompense)).join(', ')
    : earnedCount > 0 ? `${earnedCount > 1 ? `${earnedCount} × ` : ''}${single}` : '';
  if (earned) {
    return { titre: '🎁 Récompense gagnée !', body: `Bravo${name ? ` ${name}` : ''} ! À vous : ${earned}. Montrez votre carte au commerce pour en profiter.` };
  }

  const state = tiers ? getPointRewardState(score, carte) : null;
  const waiting = state ? state.available_rewards.map((reward) => short(reward.recompense)).join(', ') : rewards > 0 ? single : '';
  const missing = state ? state.next_reward?.points_manquants ?? 0 : Math.max(0, getProgramThreshold(carte) - score);
  const nextLabel = state ? short(state.next_reward?.recompense ?? '') : single;
  const balance = type === 'tampons' ? `Vous en êtes à ${score}/${getProgramThreshold(carte)}.` : `Vous avez ${countUnit(score, 'points')}.`;
  const next = missing > 0 ? ` Encore ${countUnit(missing, type)} avant : ${nextLabel}.` : '';
  return {
    titre: type === 'tampons' ? '🎉 Nouveau tampon !' : `🎉 ${countUnit(change.valeur, 'points')} ajouté${change.valeur > 1 ? 's' : ''} !`,
    body: `${thanks} ! ${balance}${waiting ? ` 🎁 À utiliser : ${waiting}.` : next}`,
  };
}

/**
 * Notification des clients qui ont la carte dans leur navigateur. Ne bloque jamais la caisse.
 * Le nom de la carte est dans le titre : contrairement à Apple et Google, le navigateur ne l'affiche pas.
 */
export async function sendVisitWebPush(
  db: ReturnType<typeof createServiceClient>,
  clientId: string,
  carte: { nom?: string | null; logo_url?: string | null },
  message: VisitMessage,
): Promise<void> {
  try {
    const { data } = await db
      .from('web_push_subscriptions')
      .select('endpoint, p256dh, auth, carte_id, client_id')
      .eq('client_id', clientId)
      .eq('enabled', true);
    if (!data?.length) return;

    const siteUrl = getPublicSiteUrl();
    const nom = short(carte.nom?.trim() ?? '');
    const result = await sendPersonalizedPushNotifications(data.map((row) => ({
      endpoint: row.endpoint,
      p256dh: row.p256dh,
      auth: row.auth,
      clickUrl: `${siteUrl}/carte/${row.carte_id}/web?client=${row.client_id}`,
    })), nom ? `${nom} · ${message.titre}` : message.titre, message.body, carte.logo_url ?? undefined);

    const now = new Date().toISOString();
    const update = (endpoints: string[], values: Record<string, unknown>) => (endpoints.length
      ? db.from('web_push_subscriptions').update({ ...values, updated_at: now }).in('endpoint', endpoints).eq('client_id', clientId)
      : null);
    await Promise.all([
      update(result.successfulTokens, { last_success_at: now, last_error: null }),
      // Le navigateur ne veut plus de cet abonnement : on n'essaie plus de lui écrire.
      update(result.invalidTokens, { enabled: false, last_error_at: now, last_error: 'invalid-subscription' }),
    ]);
  } catch (error) {
    console.warn('[visit web-push]', error instanceof Error ? error.message : error);
  }
}
