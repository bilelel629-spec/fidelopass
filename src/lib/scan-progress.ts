// Ce que le commerçant doit lire à la caisse : où en est le client, et ce qu'il a gagné.

type Reward = { seuil: number; recompense: string; points_manquants?: number };
type RewardState = { available_rewards?: Reward[]; next_reward?: Reward | null } | null;

export type ScannedCustomer = {
  demo?: boolean;
  client: {
    id: string;
    nom: string | null;
    points_actuels: number;
    tampons_actuels: number;
    recompenses_obtenues: number;
  };
  carte: { type: 'points' | 'tampons'; reward_description?: string | null; rewards_multi_enabled?: boolean };
  progress: { current: number; goal: number; label: string };
  reward_state?: RewardState;
  can_use_reward?: boolean;
};

export type AvailableReward = { label: string; count: number; threshold?: number };

export function countUnit(value: number, type: 'points' | 'tampons'): string {
  const unit = type === 'points' ? 'point' : 'tampon';
  return `${value} ${unit}${value > 1 ? 's' : ''}`;
}

function usesTiers(payload: ScannedCustomer): boolean {
  return payload.carte.type === 'points' && payload.carte.rewards_multi_enabled === true;
}

/** Récompenses que le client peut prendre maintenant. */
export function availableRewards(payload: ScannedCustomer): AvailableReward[] {
  if (usesTiers(payload)) {
    return (payload.reward_state?.available_rewards ?? [])
      .map((reward) => ({ label: reward.recompense, count: 1, threshold: reward.seuil }));
  }
  const count = payload.client.recompenses_obtenues ?? 0;
  return count > 0 ? [{ label: payload.carte.reward_description || 'Récompense', count }] : [];
}

export function progressText(payload: ScannedCustomer): string {
  return `${payload.progress.current} / ${payload.progress.goal} ${payload.progress.label}`;
}

/** « Encore 3 tampons avant : 1 café offert ». */
export function nextRewardText(payload: ScannedCustomer): string {
  if (usesTiers(payload)) {
    const next = payload.reward_state?.next_reward;
    if (!next) return 'Toutes les récompenses sont accessibles';
    const missing = next.points_manquants ?? Math.max(0, next.seuil - payload.client.points_actuels);
    return `Encore ${countUnit(missing, 'points')} avant : ${next.recompense}`;
  }
  const missing = Math.max(0, payload.progress.goal - payload.progress.current);
  return `Encore ${countUnit(missing, payload.carte.type)} avant : ${payload.carte.reward_description || 'sa récompense'}`;
}

/** Récompenses gagnées par le dernier ajout. */
export function newlyEarnedRewards(before: ScannedCustomer, after: ScannedCustomer): AvailableReward[] {
  if (usesTiers(after)) {
    const known = new Set(availableRewards(before).map((reward) => reward.threshold));
    return availableRewards(after).filter((reward) => !known.has(reward.threshold));
  }
  const earned = (after.client.recompenses_obtenues ?? 0) - (before.client.recompenses_obtenues ?? 0);
  return earned > 0 ? [{ label: after.carte.reward_description || 'Récompense', count: earned }] : [];
}

/** Fiche à jour après un passage, à partir du solde renvoyé par le serveur. */
export function withNewBalance(
  payload: ScannedCustomer,
  client: { points_actuels: number; tampons_actuels: number; recompenses_obtenues: number; reward_state?: RewardState },
): ScannedCustomer {
  const isPoints = payload.carte.type === 'points';
  const rewardState = client.reward_state ?? payload.reward_state;
  const updated: ScannedCustomer = {
    ...payload,
    client: {
      ...payload.client,
      points_actuels: client.points_actuels,
      tampons_actuels: client.tampons_actuels,
      recompenses_obtenues: client.recompenses_obtenues,
    },
    progress: {
      ...payload.progress,
      current: isPoints ? client.points_actuels : client.tampons_actuels,
      goal: usesTiers(payload) ? rewardState?.next_reward?.seuil ?? payload.progress.goal : payload.progress.goal,
    },
    reward_state: rewardState,
  };
  return { ...updated, can_use_reward: availableRewards(updated).length > 0 };
}

/**
 * Une carte reste souvent quelques secondes devant la caméra. Le même code n'est repris
 * qu'une fois la carte retirée, sinon la fiche du client se rouvre toute seule.
 */
export function createRepeatGuard(delayMs = 2500) {
  let lastCode = '';
  let until = 0;
  return {
    shouldIgnore(code: string, now = Date.now()): boolean {
      if (code !== lastCode || now >= until) return false;
      until = now + delayMs;
      return true;
    },
    remember(code: string, now = Date.now()) {
      lastCode = code;
      until = now + delayMs;
    },
    /** La fiche vient d'être fermée : la carte est peut-être encore devant la caméra. */
    renew(now = Date.now()) {
      if (lastCode) until = now + delayMs;
    },
    forget() {
      lastCode = '';
      until = 0;
    },
  };
}
