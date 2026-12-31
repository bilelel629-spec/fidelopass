import { getActiveScore, getProgramThreshold, getProgramType, type LoyaltyCarteLike, type LoyaltyClientLike } from './loyalty-progress';

type Balance = LoyaltyClientLike & { nom?: string | null };

/** `%` est réservé au repère d'Apple : il ne doit jamais venir d'un nom ou d'un texte libre. */
export function firstName(nom: string | null | undefined): string {
  return (nom ?? '').replaceAll('%', '').trim().split(/\s+/)[0]?.slice(0, 20) ?? '';
}

/**
 * Textes affichés par l'iPhone quand une valeur de la carte change.
 * Apple exige `%@` (remplacé par la nouvelle valeur) : sans lui, l'iPhone affiche
 * seulement « Votre carte a été modifiée ».
 * Le serveur ne connaît que le nouvel état de la carte : chaque texte doit rester vrai quel que soit l'ancien.
 */
export function getWalletChangeMessages(
  carte: LoyaltyCarteLike,
  client: Balance,
  rewardsAvailable: number,
  remaining = Math.max(0, getProgramThreshold(carte) - getActiveScore(carte, client)),
  corrected = false,
) {
  // Retrait à la main : ni « Nouveau tampon », ni « Récompense utilisée ».
  if (corrected) return { solde: 'Votre solde a été corrigé : %@.', recompensesDisponibles: 'Récompenses disponibles : %@.' };

  const name = firstName(client.nom);
  const comma = name ? `, ${name}` : '';
  const thanks = name ? `Merci ${name}` : 'Merci';
  const isTampons = getProgramType(carte) === 'tampons';
  const score = getActiveScore(carte, client);
  const next = rewardsAvailable > 0
    ? ' 🎁 Une récompense vous attend.'
    : remaining > 0 ? ` Plus que ${remaining} avant votre récompense.` : ' Votre récompense est à portée.';

  let solde: string;
  if (score === 0) {
    solde = rewardsAvailable > 0
      ? `🎁 Bravo${comma} ! Votre récompense est débloquée. Votre carte repart à %@.`
      : 'Votre solde est maintenant de %@.';
  } else {
    solde = isTampons
      ? `🎉 Nouveau tampon${comma} ! Vous en êtes à %@.${next}`
      : `🎉 ${thanks} ! Votre solde de points : %@.${next}`;
  }

  return {
    solde,
    recompensesDisponibles: rewardsAvailable === 0
      ? `✅ Récompense utilisée. ${thanks} ! Récompenses disponibles : %@.`
      : 'Récompenses disponibles : %@.',
  };
}
