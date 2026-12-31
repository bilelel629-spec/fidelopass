import assert from 'node:assert/strict';
import test from 'node:test';
import {
  availableRewards, createRepeatGuard, newlyEarnedRewards, nextRewardText, progressText, withNewBalance, type ScannedCustomer,
} from '../src/lib/scan-progress';

const stamps = (tampons: number, recompenses = 0): ScannedCustomer => ({
  client: { id: 'c', nom: 'Marie', points_actuels: 0, tampons_actuels: tampons, recompenses_obtenues: recompenses },
  carte: { type: 'tampons', reward_description: '1 café offert' },
  progress: { current: tampons, goal: 10, label: 'tampons' },
});
const tiers = [{ seuil: 50, recompense: 'Un café' }, { seuil: 100, recompense: 'Un repas' }];
const tierState = (points: number) => ({
  available_rewards: tiers.filter((tier) => points >= tier.seuil),
  next_reward: tiers.map((tier) => ({ ...tier, points_manquants: tier.seuil - points })).find((tier) => tier.points_manquants > 0) ?? null,
});
const points = (value: number): ScannedCustomer => ({
  client: { id: 'c', nom: 'Marie', points_actuels: value, tampons_actuels: 0, recompenses_obtenues: 0 },
  carte: { type: 'points', reward_description: null, rewards_multi_enabled: true },
  progress: { current: value, goal: tierState(value).next_reward?.seuil ?? 100, label: 'points' },
  reward_state: tierState(value),
});

test('dit où en est le client, au singulier comme au pluriel', () => {
  assert.equal(progressText(stamps(3)), '3 / 10 tampons');
  assert.equal(nextRewardText(stamps(3)), 'Encore 7 tampons avant : 1 café offert');
  assert.equal(nextRewardText(stamps(9)), 'Encore 1 tampon avant : 1 café offert');
  assert.equal(nextRewardText(points(60)), 'Encore 40 points avant : Un repas');
  assert.equal(nextRewardText(points(120)), 'Toutes les récompenses sont accessibles');
});

test('annonce seulement la récompense gagnée par ce passage', () => {
  const before = stamps(9, 1);
  const after = withNewBalance(before, { points_actuels: 0, tampons_actuels: 0, recompenses_obtenues: 2 });
  assert.equal(progressText(after), '0 / 10 tampons');
  assert.deepEqual(newlyEarnedRewards(before, after), [{ label: '1 café offert', count: 1 }]);
  assert.deepEqual(newlyEarnedRewards(stamps(3, 1), stamps(4, 1)), []);
  assert.equal(availableRewards(after)[0].count, 2);
});

test('suit les paliers de points', () => {
  const before = points(60);
  const after = withNewBalance(before, { points_actuels: 110, tampons_actuels: 0, recompenses_obtenues: 0, reward_state: tierState(110) });
  assert.deepEqual(newlyEarnedRewards(before, after).map((reward) => reward.label), ['Un repas']);
  assert.deepEqual(availableRewards(after).map((reward) => reward.threshold), [50, 100]);
  assert.equal(withNewBalance(before, { points_actuels: 10, tampons_actuels: 0, recompenses_obtenues: 0, reward_state: tierState(10) }).progress.goal, 50);
});

test('ignore la même carte tant qu’elle reste devant la caméra', () => {
  const guard = createRepeatGuard(1000);
  assert.equal(guard.shouldIgnore('A', 0), false);
  guard.remember('A', 0);
  assert.equal(guard.shouldIgnore('A', 900), true);
  assert.equal(guard.shouldIgnore('A', 1800), true);
  assert.equal(guard.shouldIgnore('B', 1900), false);
  assert.equal(guard.shouldIgnore('A', 2900), false);
  guard.remember('A', 3000);
  guard.renew(9000);
  assert.equal(guard.shouldIgnore('A', 9500), true);
  guard.forget();
  assert.equal(guard.shouldIgnore('A', 3001), false);
});
