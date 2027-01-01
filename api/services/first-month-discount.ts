import Stripe from 'stripe';


/**
 * Apply the one-charge offer to the canonical monthly plan price.
 * The regular price remains on the subscription so renewals and plan
 * identification continue to work normally after the discount expires.
 */
export async function resolveFirstMonthCoupon(stripe: Stripe, priceId: string, code: string, cents: number): Promise<string> {
  const price = await stripe.prices.retrieve(priceId);
  if (
    price.currency !== 'eur'
    || price.recurring?.interval !== 'month'
    || price.recurring.interval_count !== 1
    || price.unit_amount === null
    || price.unit_amount <= cents
  ) {
    throw new Error(`Ce tarif ne permet pas d’appliquer le code ${code}.`);
  }

  const productId = typeof price.product === 'string' ? price.product : price.product.id;
  const amountOff = price.unit_amount - cents;
  const id = `fidelopass-${code.toLowerCase()}-first-month-${price.id}-${amountOff}`;

  const validate = (coupon: Stripe.Coupon) => {
    if (
      !coupon.valid
      || coupon.duration !== 'once'
      || coupon.currency !== 'eur'
      || coupon.amount_off !== amountOff
      || coupon.applies_to?.products.length !== 1
      || coupon.applies_to.products[0] !== productId
    ) {
      throw new Error(`Le coupon Stripe ${code} est indisponible ou mal configuré.`);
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
      name: `${code} — premier mois à ${(cents / 100).toFixed(2).replace('.', ',')} €`,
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
