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

type Movement = { type: string; valeur: number | null; points_avant: number | null; points_apres: number | null; created_at: string };

/** La date de la carte et celle du mouvement sont écrites l'une après l'autre : elles diffèrent un peu. */
const SAME_MOVEMENT_MS = 10_000;

/**
 * Le nombre de récompenses a-t-il bougé depuis la carte que l'iPhone possède déjà (`phoneVersion`) ?
 * Sinon il ne faut rien annoncer : l'iPhone préviendrait le client pour un simple changement d'écriture (« 1 » devenu « 🎁 »).
 */
export function rewardCountMoved(movement: Movement | null | undefined, phoneVersion?: string | null): boolean {
  if (!movement) return false;
  const phoneDate = Date.parse(phoneVersion ?? '');
  if (Date.parse(movement.created_at) <= phoneDate + SAME_MOVEMENT_MS) return false;
  if (movement.type === 'recompense') return true;
  const before = movement.points_avant ?? 0;
  const after = movement.points_apres ?? 0;
  // Carte complétée : le solde est reparti de zéro. Récompense reprise à la main : le solde remonte.
  if (movement.type.startsWith('ajout_')) return after < before + (movement.valeur ?? 0);
  return movement.type.startsWith('retrait_') && after > before;
}
