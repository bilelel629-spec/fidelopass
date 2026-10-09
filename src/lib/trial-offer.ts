export const EXTENDED_TRIAL_CODE = 'ZERORISQUE';

/** Shared copy/validation; checkout always revalidates against the commerce's history. */
export function resolveTrialOffer(code: string | undefined, hasUsedTrial: boolean, now = new Date()) {
  const promotionCode = (code ?? '').trim().toUpperCase();
  if (promotionCode && promotionCode !== EXTENDED_TRIAL_CODE) {
    throw new Error('Code d’essai invalide. Les codes de réduction se saisissent sur Stripe.');
  }
  if (promotionCode && hasUsedTrial) {
    throw new Error('Ce code est réservé aux commerces qui n’ont pas encore bénéficié d’un essai gratuit.');
  }

  if (!promotionCode) {
    return {
      promotionCode: '',
      subscriptionData: hasUsedTrial ? {} : { trial_period_days: 14 },
    };
  }

  // Three calendar months, clamped to the last day for dates such as November 30.
  const end = new Date(now);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 3);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));

  return {
    promotionCode,
    subscriptionData: { trial_end: Math.floor(end.getTime() / 1000) },
  };
}
