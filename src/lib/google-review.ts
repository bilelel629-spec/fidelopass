/** Lien de la fiche Google d'un commerce. Null si l'adresse ne mène pas chez Google. */
export function googleReviewLink(value: string): string | null {
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    url.protocol = 'https:';
    return /(^|\.)(google\.(com?\.)?[a-z]{2,3}|g\.page|goo\.gl|g\.co|share\.google)$/i.test(url.hostname) && url.toString().length <= 500 ? url.toString() : null;
  } catch {
    return null;
  }
}
