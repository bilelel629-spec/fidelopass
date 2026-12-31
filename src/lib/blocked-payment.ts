/**
 * Abonnement existant dont le paiement n'est pas passé. Choisir une formule est alors refusé
 * par le serveur : la seule issue est « Mon compte », où l'on change de carte bancaire.
 */
export const BLOCKED_PAYMENT_PAGE = '/dashboard/parametres?tab=abonnement';

export function isPaymentBlocked(billing: Record<string, any> | null | undefined): boolean {
  return Boolean(billing && !billing.has_access && billing.is_subscription && billing.can_open_portal)
    && ['past_due', 'incomplete'].includes(String(billing!.billing_status));
}
