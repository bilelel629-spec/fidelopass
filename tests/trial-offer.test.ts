import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveTrialOffer } from '../src/lib/trial-offer';

test('sans code, conserve les 14 jours initiaux et interdit un second essai', () => {
  assert.deepEqual(resolveTrialOffer(undefined, false).subscriptionData, { trial_period_days: 14 });
  assert.deepEqual(resolveTrialOffer('   ', true).subscriptionData, {});
});

test('ZERORISQUE remplace les 14 jours par trois mois calendaires', () => {
  const offer = resolveTrialOffer('  zerorisque  ', false, new Date('2026-10-09T10:30:00Z'));
  assert.equal(offer.promotionCode, 'ZERORISQUE');
  assert.deepEqual(offer.subscriptionData, { trial_end: Date.parse('2027-01-09T10:30:00Z') / 1000 });
});

test('gère les fins de mois et les années bissextiles sans déborder au mois suivant', () => {
  for (const [start, end] of [
    ['2026-11-30', '2027-02-28'],
    ['2027-11-30', '2028-02-29'],
    ['2026-01-31', '2026-04-30'],
    ['2026-12-31', '2027-03-31'],
  ]) {
    const offer = resolveTrialOffer('ZERORISQUE', false, new Date(`${start}T12:00:00Z`));
    assert.equal(offer.subscriptionData.trial_end, Date.parse(`${end}T12:00:00Z`) / 1000);
  }
});

test('refuse les codes inconnus et les essais déjà consommés', () => {
  assert.throws(() => resolveTrialOffer('ZERORISQUE2', false), /invalide/);
  assert.throws(() => resolveTrialOffer('ZERORISQUE', true), /pas encore bénéficié/);
});
