import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalTrialCode, resolveTrialOffer, validateTrialOfferBilling } from '../src/lib/trial-offer';

const inDecember = new Date('2026-12-20T12:00:00Z');

test('sans code, conserve les 14 jours initiaux et interdit un second essai', () => {
  assert.deepEqual(resolveTrialOffer(undefined, false).subscriptionData, { trial_period_days: 14 });
  assert.deepEqual(resolveTrialOffer('   ', true).subscriptionData, {});
});

test('ZERORISQUE remplace les 14 jours par trois mois calendaires', () => {
  const offer = resolveTrialOffer('  zerorisque  ', false, new Date('2026-10-09T10:30:00Z'));
  assert.equal(offer.promotionCode, 'ZERORISQUE');
  assert.equal(offer.trialMonths, 3);
  assert.equal(offer.firstPaidMonthCents, null);
  assert.deepEqual(offer.subscriptionData, { trial_end: Date.parse('2027-01-09T10:30:00Z') / 1000 });
});

test('DECEMBRE offre un mois au total, sans ajouter les 14 jours habituels', () => {
  const offer = resolveTrialOffer('  decembre  ', false, new Date('2026-12-15T10:30:00Z'));
  assert.equal(offer.promotionCode, 'DECEMBRE');
  assert.equal(offer.trialMonths, 1);
  assert.equal(offer.firstPaidMonthCents, 1990);
  assert.deepEqual(offer.subscriptionData, { trial_end: Date.parse('2027-01-15T10:30:00Z') / 1000 });
});

test('DECEMBRE est applicable uniquement aux abonnements mensuels en euros', () => {
  assert.doesNotThrow(() => validateTrialOfferBilling('DECEMBRE', 'monthly', 'eur'));
  assert.throws(() => validateTrialOfferBilling('DECEMBRE', 'yearly', 'eur'), /mensuels en euros/);
  assert.throws(() => validateTrialOfferBilling('DECEMBRE', 'monthly', 'chf'), /mensuels en euros/);
  assert.doesNotThrow(() => validateTrialOfferBilling('ZERORISQUE', 'yearly', 'chf'));
});

test('DECEMBRE gère les fins de mois', () => {
  for (const [start, end] of [
    ['2026-10-31', '2026-11-30'],
    ['2026-12-31', '2027-01-31'],
  ]) {
    const offer = resolveTrialOffer('DECEMBRE', false, new Date(`${start}T12:00:00Z`));
    assert.equal(offer.subscriptionData.trial_end, Date.parse(`${end}T12:00:00Z`) / 1000);
  }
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
  assert.throws(() => resolveTrialOffer('DECEMBRE', true, inDecember), /pas encore bénéficié/);
  assert.throws(() => resolveTrialOffer('DECEMBRE2', false), /invalide/);
});


test('DECEMBRE26 offre un mois calendaire sans carte, sur tous les plans et devises', () => {
  const offer = resolveTrialOffer(' decembre26 ', false, new Date('2026-12-31T12:00:00Z'));
  assert.equal(offer.promotionCode, 'DECEMBRE26');
  assert.equal(offer.trialMonths, 1);
  assert.equal(offer.requiresPaymentMethod, false);
  assert.equal(offer.firstPaidMonthCents, null);
  assert.equal(offer.subscriptionData.trial_end, Date.parse('2027-01-31T12:00:00Z') / 1000);
  assert.throws(() => resolveTrialOffer('DECEMBRE26', true, inDecember), /pas encore bénéficié/);
  assert.doesNotThrow(() => validateTrialOfferBilling('DECEMBRE26', 'yearly', 'chf'));
  assert.equal(resolveTrialOffer('DECEMBRE', false, inDecember).requiresPaymentMethod, true);
  assert.equal(resolveTrialOffer('ZERORISQUE', false).requiresPaymentMethod, true);
});

test('les codes de décembre s’arrêtent le 31 décembre 2026 à minuit, heure de Paris', () => {
  const lastSecond = new Date('2026-12-31T22:59:59Z');
  const midnight = new Date('2026-12-31T23:00:00Z');
  for (const code of ['DECEMBRE', 'DECEMBRE26']) {
    assert.doesNotThrow(() => resolveTrialOffer(code, false, lastSecond));
    assert.throws(() => resolveTrialOffer(code, false, midnight), /terminée le 31 décembre/);
  }
  assert.doesNotThrow(() => resolveTrialOffer('ZERORISQUE', false, midnight));
  assert.doesNotThrow(() => resolveTrialOffer('', false, midnight));
});

test('JANVIER2027 : un mois calendaire offert puis 19 € sur le premier paiement', () => {
  const offer = resolveTrialOffer(' janvier2027 ', false, new Date('2027-01-31T12:00:00Z'));
  assert.equal(offer.firstPaidMonthCents, 1900);
  assert.equal(offer.requiresPaymentMethod, true);
  assert.equal(offer.subscriptionData.trial_end, Date.parse('2027-02-28T12:00:00Z') / 1000);
  assert.throws(() => resolveTrialOffer('JANVIER2027', true), /pas encore bénéficié/);
  assert.throws(() => validateTrialOfferBilling('JANVIER2027', 'yearly', 'eur'), /mensuels en euros/);
  assert.throws(() => validateTrialOfferBilling('JANVIER2027', 'monthly', 'chf'), /mensuels en euros/);
});

test('JANVIER utilise la même offre et le même coupon que JANVIER2027', () => {
  const now = new Date('2027-01-31T12:00:00Z');
  const offer = resolveTrialOffer(' janvier ', false, now);
  assert.equal(offer.promotionCode, 'JANVIER');
  assert.equal(canonicalTrialCode(offer.promotionCode), 'JANVIER2027');
  assert.deepEqual({ ...offer, promotionCode: 'JANVIER2027' }, resolveTrialOffer('JANVIER2027', false, now));
  assert.throws(() => resolveTrialOffer('JANVIER', true), /pas encore bénéficié/);
  assert.throws(() => validateTrialOfferBilling('JANVIER', 'yearly', 'eur'), /mensuels en euros/);
  assert.throws(() => validateTrialOfferBilling('JANVIER', 'monthly', 'chf'), /mensuels en euros/);
});
