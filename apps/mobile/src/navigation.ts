export const SITE_ORIGIN = 'https://www.fidelopass.com';
export const AUTH_ORIGIN = 'https://oiakzcsjtfqpjmtnedax.supabase.co';
export const AUTH_CALLBACK = 'fidelopass://auth/callback';
export const START_URL = `${SITE_ORIGIN}/login?redirect=%2Fdashboard`;

export const TABS = [
  { title: 'Accueil', path: '/dashboard', icon: 'home-outline' },
  { title: 'Ma carte', path: '/dashboard/carte', icon: 'card-outline' },
  { title: 'Scanner', path: '/dashboard/scan', icon: 'scan-outline' },
  { title: 'Clients', path: '/dashboard/clients', icon: 'people-outline' },
] as const;

export const MORE_ITEMS = [
  { title: 'Notifications', path: '/dashboard/notifications', icon: 'notifications-outline' },
  { title: 'Historique', path: '/dashboard/transactions', icon: 'time-outline' },
  { title: 'Points de vente', path: '/dashboard/points-vente', icon: 'storefront-outline' },
  { title: 'QR code client', path: '/dashboard/qr-client', icon: 'qr-code-outline' },
  { title: 'Assistant carte', path: '/dashboard/assistant-carte', icon: 'sparkles-outline' },
  { title: 'Mon compte', path: '/dashboard/parametres', icon: 'person-circle-outline' },
  { title: 'Abonnement', path: '/dashboard/parametres?tab=abonnement', icon: 'receipt-outline' },
] as const;

export function isSiteUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      && !url.port && ['www.fidelopass.com', 'fidelopass.com'].includes(url.hostname);
  } catch { return false; }
}

export function isMerchantUrl(value: string): boolean {
  if (!isSiteUrl(value)) return false;
  const { pathname } = new URL(value);
  return pathname === '/dashboard' || pathname.startsWith('/dashboard/');
}

export function isOAuthUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === AUTH_ORIGIN && url.pathname === '/auth/v1/authorize'
      && ['google', 'apple'].includes(url.searchParams.get('provider') ?? '');
  } catch { return false; }
}

const APP_PAGES = new Set([
  '/login', '/reset-password', '/auth/confirm', '/onboarding', '/app', '/app/scan',
  '/app/install', '/help', '/contact',
]);

export function isAppPage(value: string): boolean {
  if (!isSiteUrl(value)) return false;
  const path = new URL(value).pathname.replace(/\/+$/, '');
  return isMerchantUrl(value) || APP_PAGES.has(path) || /^\/(?:poster|carte|review)\/[\w-]+(?:\/web)?$/.test(path);
}

export function isInvoiceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && ['invoice.stripe.com', 'files.stripe.com'].includes(url.hostname)
      && /(?:\.pdf|\/pdf)\/?$/i.test(url.pathname);
  } catch { return false; }
}

export function isExternalUrl(value: string): boolean {
  try { return ['mailto:', 'tel:'].includes(new URL(value).protocol); }
  catch { return false; }
}

/** Only this callback may transfer a session back to the trusted web origin. */
export function oauthReturnUrl(value: string): string {
  const callback = new URL(value);
  if (`${callback.protocol}//${callback.host}${callback.pathname}` !== AUTH_CALLBACK) {
    throw new Error('Retour de connexion invalide.');
  }
  const source = new URLSearchParams(callback.hash.slice(1));
  if (source.has('error') || !source.get('access_token') || !source.get('refresh_token')) {
    throw new Error('La connexion n’a pas abouti. Réessayez ou utilisez votre email et votre mot de passe.');
  }
  const fragment = new URLSearchParams();
  for (const key of ['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'type']) {
    const value = source.get(key);
    if (value) fragment.set(key, value);
  }
  return `${START_URL}#${fragment}`;
}

export function normalizeScan(value: string): string | null {
  const code = value.trim();
  // Match the existing Wallet codes/UUIDs; never interpret a scanned URL as navigation.
  return /^(?:FID-[A-Z0-9]{6,32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(code)
    ? code : null;
}
