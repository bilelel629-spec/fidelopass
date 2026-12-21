import Stripe from 'stripe';
import { DECEMBER_FIRST_PAID_MONTH_CENTS } from '../../src/lib/trial-offer';

/**
 * Apply the one-charge offer to the canonical monthly plan price.
 * The regular price remains on the subscription so renewals and plan
 * identification continue to work normally after the discount expires.
 */
export async function resolveDecemberCoupon(stripe: Stripe, priceId: string): Promise<string> {
  const price = await stripe.prices.retrieve(priceId);
  if (
    price.currency !== 'eur'
    || price.recurring?.interval !== 'month'
    || price.recurring.interval_count !== 1
    || price.unit_amount === null
    || price.unit_amount <= DECEMBER_FIRST_PAID_MONTH_CENTS
  ) {
    throw new Error('Ce tarif ne permet pas d’appliquer le code DECEMBRE.');
  }

  const productId = typeof price.product === 'string' ? price.product : price.product.id;
  const amountOff = price.unit_amount - DECEMBER_FIRST_PAID_MONTH_CENTS;
  const id = `fidelopass-decembre-first-month-${price.id}-${amountOff}`;

  const validate = (coupon: Stripe.Coupon) => {
    if (
      !coupon.valid
      || coupon.duration !== 'once'
      || coupon.currency !== 'eur'
      || coupon.amount_off !== amountOff
      || coupon.applies_to?.products.length !== 1
      || coupon.applies_to.products[0] !== productId
    ) {
      throw new Error('Le coupon Stripe DECEMBRE est indisponible ou mal configuré.');
    }
    return coupon.id;
  };
  const retrieve = () => stripe.coupons.retrieve(id, { expand: ['applies_to'] });

  try {
    return validate(await retrieve());
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing')) {
      throw error;
    }
  }

  try {
    await stripe.coupons.create({
      id,
      name: 'DECEMBRE — premier mois à 19,90 €',
      amount_off: amountOff,
      currency: 'eur',
      duration: 'once',
      applies_to: { products: [productId] },
    }, { idempotencyKey: id });
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_already_exists')) {
      throw error;
    }
  }
  return validate(await retrieve());
}
