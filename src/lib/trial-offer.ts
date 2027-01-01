export const EXTENDED_TRIAL_CODE = 'ZERORISQUE';
export const JANUARY_CODE = 'JANVIER2027';
export const JANUARY_ALIAS = 'JANVIER';
export const DECEMBER_CODE = 'DECEMBRE';
export const CARDLESS_TRIAL_CODE = 'DECEMBRE26';
export const DECEMBER_FIRST_PAID_MONTH_CENTS = 1990;
/** Fin des offres de décembre : 31 décembre 2026 à minuit, heure de Paris. */
export const DECEMBER_OFFERS_END = new Date('2027-01-01T00:00:00+01:00');
const FIRST_PAID_MONTH_CENTS: Record<string, number> = {
  [DECEMBER_CODE]: DECEMBER_FIRST_PAID_MONTH_CENTS,
  [JANUARY_CODE]: 1900,
};
const TRIAL_MONTHS: Record<string, number> = { [EXTENDED_TRIAL_CODE]: 3, [DECEMBER_CODE]: 1, [JANUARY_CODE]: 1, [CARDLESS_TRIAL_CODE]: 1 };

export function canonicalTrialCode(code: string) {
  return code === JANUARY_ALIAS ? JANUARY_CODE : code;
}

export function validateTrialOfferBilling(promotionCode: string, interval: 'monthly' | 'yearly', currency: 'eur' | 'chf') {
  if (Object.hasOwn(FIRST_PAID_MONTH_CENTS, canonicalTrialCode(promotionCode)) && (interval !== 'monthly' || currency !== 'eur')) {
    throw new Error(`Le code ${promotionCode} est réservé aux abonnements mensuels en euros.`);
  }
}

/** Shared copy/validation; checkout always revalidates against the commerce's history. */
export function resolveTrialOffer(code: string | undefined, hasUsedTrial: boolean, now = new Date()) {
  const promotionCode = (code ?? '').trim().toUpperCase();
  const canonicalCode = canonicalTrialCode(promotionCode);
  const trialMonths = Object.hasOwn(TRIAL_MONTHS, canonicalCode) ? TRIAL_MONTHS[canonicalCode] : 0;
  if (promotionCode && !trialMonths) {
    throw new Error('Code d’essai invalide. Les codes de réduction se saisissent sur Stripe.');
  }
  if ((promotionCode === DECEMBER_CODE || promotionCode === CARDLESS_TRIAL_CODE) && now >= DECEMBER_OFFERS_END) {
    throw new Error('Cette offre s’est terminée le 31 décembre 2026.');
  }
  if (promotionCode && hasUsedTrial) {
    throw new Error('Ce code est réservé aux commerces qui n’ont pas encore bénéficié d’un essai gratuit.');
  }

  if (!promotionCode) {
    return {
      promotionCode: '',
      requiresPaymentMethod: true,
      trialMonths: 0,
      firstPaidMonthCents: null,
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
    requiresPaymentMethod: promotionCode !== CARDLESS_TRIAL_CODE,
    trialMonths,
    firstPaidMonthCents: FIRST_PAID_MONTH_CENTS[canonicalCode] ?? null,
    subscriptionData: { trial_end: Math.floor(end.getTime() / 1000) },
  };
}

export function firstMonthMessage(code: string, cents: number) {
  const amount = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0 }).format(cents / 100);
  return `${code} appliqué : 1 mois d’essai gratuit, puis le premier mois payant à ${amount} €. Le tarif mensuel habituel reprend ensuite. Résiliez avant la fin de l’essai pour ne pas être facturé.`;
}
