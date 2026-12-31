// Les chiffres de l'accueil : qui est venu, qui revient, qui attend une récompense.
import { getProgramThreshold, getProgramType, usesMultiplePointRewards, type LoyaltyCarteLike } from './loyalty-progress';
import { getPointRewardTiers, type PointRewardProgram } from './point-rewards';

export const CUSTOMER_GROUPS = ['recompense', 'bientot', 'absents'] as const;
export type CustomerGroup = (typeof CUSTOMER_GROUPS)[number];
export type InsightCarte = LoyaltyCarteLike & PointRewardProgram & { id: string };
export type InsightMovement = { client_id: string | null; type: string; note: string | null; created_at: string };

export const ABSENT_DAYS = 30;
const DAY = 86_400_000;

export const isCustomerGroup = (value: unknown): value is CustomerGroup => CUSTOMER_GROUPS.includes(value as CustomerGroup);

/** Filtre de la base pour un groupe de clients. `null` : personne ne peut en faire partie. */
export function customerGroupFilter(group: CustomerGroup, cartes: InsightCarte[], now = new Date()): string | null {
  if (group === 'absents') {
    const limit = new Date(now.getTime() - ABSENT_DAYS * DAY).toISOString();
    return `derniere_visite.lt.${limit},and(derniere_visite.is.null,created_at.lt.${limit})`;
  }
  const filters = cartes.flatMap((carte) => {
    const score = getProgramType(carte) === 'points' ? 'points_actuels' : 'tampons_actuels';
    const multiple = usesMultiplePointRewards(carte);
    const goals = multiple ? getPointRewardTiers(carte).map(({ seuil }) => seuil) : [getProgramThreshold(carte)];
    if (group === 'recompense') {
      return [multiple ? `and(carte_id.eq.${carte.id},${score}.gte.${Math.min(...goals)})` : `and(carte_id.eq.${carte.id},recompenses_obtenues.gt.0)`];
    }
    // Il reste au plus un cinquième du chemin : 2 tampons sur 10, 20 points sur 100. Jamais une carte encore vide.
    return goals.filter((goal) => goal > 1).map((goal) =>
      `and(carte_id.eq.${carte.id},${score}.gte.${Math.max(1, goal - Math.max(1, Math.round(goal / 5)))},${score}.lt.${goal})`);
  });
  return filters.length ? filters.join(',') : null;
}

/** Une vraie venue : ni correction à la main, ni bonus ajouté sans que le client soit là. */
export function isVisit({ type, note }: Pick<InsightMovement, 'type' | 'note'>): boolean {
  if (type === 'recompense') return true;
  return type.startsWith('ajout') && !/^(Ajustement manuel|Bonus anniversaire automatique|Récompense avis Google)/.test(note ?? '');
}

export function safeTimeZone(value: string | undefined): string {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: value || 'Europe/Paris' }).resolvedOptions().timeZone;
  } catch {
    return 'Europe/Paris';
  }
}

/** Un client compte une fois par jour, même si la caisse a enregistré plusieurs choses. */
export function summarizeVisits(movements: InsightMovement[], timeZone: string, now = new Date()) {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const visitors = new Map<string, Set<string>>();
  const daysPerClient = new Map<string, Set<string>>();
  let rewards = 0;
  for (const movement of movements) {
    if (movement.type === 'recompense') rewards += 1;
    if (!movement.client_id || !isVisit(movement)) continue;
    const day = format.format(new Date(movement.created_at));
    if (!visitors.has(day)) visitors.set(day, new Set());
    visitors.get(day)!.add(movement.client_id);
    if (!daysPerClient.has(movement.client_id)) daysPerClient.set(movement.client_id, new Set());
    daysPerClient.get(movement.client_id)!.add(day);
  }
  const today = Date.parse(`${format.format(now)}T00:00:00Z`);
  const days = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(today - (13 - index) * DAY).toISOString().slice(0, 10);
    return { date, clients: visitors.get(date)?.size ?? 0 };
  });
  return {
    days,
    rewards30d: rewards,
    active30d: daysPerClient.size,
    returning30d: [...daysPerClient.values()].filter((set) => set.size > 1).length,
  };
}
