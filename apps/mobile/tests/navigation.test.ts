import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_CALLBACK, MORE_ITEMS, TABS, isExternalUrl, isInvoiceUrl, isMerchantUrl, isOAuthUrl, isAppPage, isSiteUrl, normalizeScan, oauthReturnUrl } from '../src/navigation.ts';

test('seuls les domaines HTTPS Fidelopass reçoivent le pont natif', () => {
  assert.ok(isSiteUrl('https://www.fidelopass.com/dashboard'));
  assert.ok(isSiteUrl('https://fidelopass.com/dashboard'));
  for (const url of ['http://www.fidelopass.com', 'https://www.fidelopass.com.evil.test', 'https://www.fidelopass.com@evil.test', 'https://user@www.fidelopass.com', 'https://www.fidelopass.com:444', 'file:///etc/passwd', 'javascript:alert(1)']) assert.equal(isSiteUrl(url), false, url);
  assert.ok(isMerchantUrl('https://www.fidelopass.com/dashboard/clients'));
  assert.equal(isMerchantUrl('https://www.fidelopass.com/dashboard-fake'), false);
});

test('les fonctions commerçantes ont toutes une destination dans la navigation', () => {
  const paths = [...TABS, ...MORE_ITEMS].map((item) => item.path.split('?')[0]);
  for (const name of ['', '/carte', '/scan', '/clients', '/notifications', '/transactions', '/points-vente', '/qr-client', '/assistant-carte', '/parametres']) assert.ok(paths.includes(`/dashboard${name}`));
});

test('paiements et connexion sont limités à leurs services officiels', () => {
  for (const url of ['/login', '/reset-password', '/dashboard/parametres?tab=abonnement', '/poster/test']) assert.ok(isAppPage('https://www.fidelopass.com' + url));
  for (const url of ['https://checkout.stripe.com/c/pay/cs_fake', 'https://billing.stripe.com/p/session/fake', ...['/', '/pricing', '/abonnement/choix', '/register', '/reseller', '/admin'].map(path => 'https://www.fidelopass.com' + path)]) {
    assert.equal(isAppPage(url), false);
    assert.equal(isExternalUrl(url), false);
  }
  assert.equal(isInvoiceUrl('https://invoice.stripe.com/i/fixture'), false);
  assert.ok(isInvoiceUrl('https://invoice.stripe.com/i/fixture/pdf'));
  assert.equal(isInvoiceUrl('https://invoice.stripe.com.evil.test/i/fixture/pdf'), false);
  assert.equal(isInvoiceUrl('file:///facture.pdf'), false);
  assert.ok(isOAuthUrl('https://oiakzcsjtfqpjmtnedax.supabase.co/auth/v1/authorize?provider=google'));
  assert.equal(isOAuthUrl('https://evil.test/auth/v1/authorize?provider=google'), false);
  assert.equal(isOAuthUrl('https://oiakzcsjtfqpjmtnedax.supabase.co/auth/v1/authorize?provider=github'), false);
  assert.equal(isExternalUrl('intent://open'), false);
  assert.equal(isExternalUrl('javascript:alert(1)'), false);
  assert.ok(isExternalUrl('mailto:contact@fidelopass.com'));
});

test('le retour OAuth transporte uniquement la session sur le site officiel', () => {
  const target = new URL(oauthReturnUrl(`${AUTH_CALLBACK}#access_token=fake-access&refresh_token=fake-refresh&expires_in=3600&token_type=bearer&provider_token=excluded&redirect=https://evil.test`));
  assert.equal(target.origin, 'https://www.fidelopass.com');
  assert.equal(target.pathname, '/login');
  const hash = new URLSearchParams(target.hash.slice(1));
  assert.equal(hash.get('refresh_token'), 'fake-refresh');
  assert.equal(hash.has('provider_token'), false);
  assert.equal(hash.has('redirect'), false);
  assert.throws(() => oauthReturnUrl('fidelopass://evil/callback#access_token=x&refresh_token=y'));
  assert.throws(() => oauthReturnUrl(`${AUTH_CALLBACK}#error=access_denied`));
  assert.throws(() => oauthReturnUrl(`${AUTH_CALLBACK}#access_token=alone`));
});

test('un scan ne devient jamais une URL ou une commande', () => {
  assert.equal(normalizeScan(' FID-ABC12345 '), 'FID-ABC12345');
  assert.equal(normalizeScan('123e4567-e89b-12d3-a456-426614174000'), '123e4567-e89b-12d3-a456-426614174000');
  for (const code of ['https://evil.test', '<script>alert(1)</script>', 'javascript:alert(1)', 'FID-', '', 'FID-abc;alert(1)']) assert.equal(normalizeScan(code), null);
});
