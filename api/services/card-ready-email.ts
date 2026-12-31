import { getPublicSiteUrl } from '../utils/public-site-url';

type CardReadyEmailInput = {
  toEmail: string;
  commerceName: string;
};

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_CONTACT_EMAIL = 'contact@duo-agency.com';

function htmlEscape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildCardReadyHtml(input: CardReadyEmailInput) {
  const siteUrl = getPublicSiteUrl();
  return `
  <div style="margin:0;padding:0;background:#f8fbff;font-family:Inter,Arial,sans-serif;color:#0f172a;">
    <div style="max-width:640px;margin:0 auto;padding:28px 18px 40px;">
      <div style="background:#ffffff;border:1px solid #dbeafe;border-radius:24px;overflow:hidden;">
        <div style="padding:18px 28px;">
          <img src="${siteUrl}/logo-premium-cropped.png" alt="Fidelopass" style="height:48px;width:auto;display:block;" />
        </div>
        <div style="padding:24px 28px;background:#1e3a8a;background:linear-gradient(135deg,#0f172a 0%,#312e81 55%,#0284c7 100%);">
          <h1 style="margin:0;color:#fff;font-size:28px;line-height:1.15;font-weight:800;">Votre carte de fidélité est prête</h1>
        </div>
        <div style="padding:26px 28px;">
          <p style="margin:0;font-size:16px;line-height:1.65;color:#334155;">
            Bonjour <strong style="color:#0f172a;">${htmlEscape(input.commerceName)}</strong>,<br />
            notre designer a terminé votre carte. Regardez-la, puis dites-nous si elle vous convient ou si vous voulez changer quelque chose.
          </p>
          <a href="${siteUrl}/dashboard/assistant-carte" style="display:inline-block;margin-top:20px;border-radius:14px;background:#2563eb;color:#fff;text-decoration:none;font-weight:800;padding:13px 22px;font-size:15px;">
            Voir et valider ma carte
          </a>
        </div>
        <div style="padding:14px 28px 26px;background:#f8fafc;border-top:1px solid #e2e8f0;">
          <p style="margin:0;font-size:12px;color:#64748b;line-height:1.7;">
            Une question ? Écrivez-nous à
            <a href="mailto:${DEFAULT_CONTACT_EMAIL}" style="color:#1d4ed8;text-decoration:none;">${DEFAULT_CONTACT_EMAIL}</a>.
          </p>
        </div>
      </div>
    </div>
  </div>
  `.trim();
}

function buildText(input: CardReadyEmailInput) {
  return [
    `Bonjour ${input.commerceName},`,
    '',
    'Notre designer a terminé votre carte de fidélité.',
    'Regardez-la, puis dites-nous si elle vous convient ou si vous voulez changer quelque chose :',
    `${getPublicSiteUrl()}/dashboard/assistant-carte`,
    '',
    `Une question ? ${DEFAULT_CONTACT_EMAIL}`,
  ].join('\n');
}

/** Prévient le commerçant que la carte préparée par le designer attend sa validation. */
export async function sendCardReadyEmail(input: CardReadyEmailInput): Promise<{ ok: boolean }> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn('[card-ready-email] BREVO_API_KEY manquant, email ignoré');
    return { ok: false };
  }

  const response = await fetch(BREVO_API_URL, {
    method: 'POST',
    headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: {
        email: process.env.BREVO_SENDER_EMAIL || DEFAULT_CONTACT_EMAIL,
        name: process.env.BREVO_SENDER_NAME || 'Fidelopass',
      },
      to: [{ email: input.toEmail, name: input.commerceName }],
      subject: 'Votre carte de fidélité est prête à valider',
      htmlContent: buildCardReadyHtml(input),
      textContent: buildText(input),
      tags: ['card-ready'],
    }),
  });
  if (!response.ok) {
    console.error('[card-ready-email] Brevo error:', response.status, await response.text().catch(() => ''));
    return { ok: false };
  }
  return { ok: true };
}
