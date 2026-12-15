export const EXTENDED_TRIAL_CODE = 'ZERORISQUE';
const TRIAL_MONTHS: Record<string, number> = { [EXTENDED_TRIAL_CODE]: 3, DECEMBRE: 1 };

/** Shared copy/validation; checkout always revalidates against the commerce's history. */
export function resolveTrialOffer(code: string | undefined, hasUsedTrial: boolean, now = new Date()) {
  const promotionCode = (code ?? '').trim().toUpperCase();
  const trialMonths = Object.hasOwn(TRIAL_MONTHS, promotionCode) ? TRIAL_MONTHS[promotionCode] : 0;
  if (promotionCode && !trialMonths) {
    throw new Error('Code d’essai invalide. Les codes de réduction se saisissent sur Stripe.');
  }
  if (promotionCode && hasUsedTrial) {
    throw new Error('Ce code est réservé aux commerces qui n’ont pas encore bénéficié d’un essai gratuit.');
  }

  if (!promotionCode) {
    return {
      promotionCode: '',
      trialMonths: 0,
      subscriptionData: hasUsedTrial ? {} : { trial_period_days: 14 },
    };
  }

  // Calendar months, clamped to the last day when the target month is shorter.
  const end = new Date(now);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + trialMonths);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));

  return {
    promotionCode,
    trialMonths,
    subscriptionData: { trial_end: Math.floor(end.getTime() / 1000) },
  };
}
