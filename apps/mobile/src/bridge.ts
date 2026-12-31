export const MAX_EXPORT_BYTES = 10 * 1024 * 1024;
export type ExportMessage = { type: 'export'; name: string; mime: string; base64: string };
export type LocationRequest = { type: 'location'; id: string; highAccuracy: boolean; maximumAge: number };
const MIME_TYPES = new Set(['text/csv', 'text/plain', 'image/png', 'image/jpeg', 'image/svg+xml', 'application/pdf']);

export function parseLocationRequest(value: unknown): LocationRequest | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Partial<LocationRequest>;
  if (data.type !== 'location' || typeof data.id !== 'string' || !/^[a-z0-9-]{1,60}$/i.test(data.id)
    || typeof data.highAccuracy !== 'boolean' || typeof data.maximumAge !== 'number'
    || !Number.isFinite(data.maximumAge) || data.maximumAge < 0 || data.maximumAge > 300000) return null;
  return { type: 'location', id: data.id, highAccuracy: data.highAccuracy, maximumAge: data.maximumAge };
}

export function parseExport(value: unknown): ExportMessage | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Partial<ExportMessage>;
  if (data.type !== 'export' || typeof data.name !== 'string' || typeof data.mime !== 'string'
    || typeof data.base64 !== 'string' || !MIME_TYPES.has(data.mime)
    || !data.base64.length || data.base64.length > Math.ceil(MAX_EXPORT_BYTES / 3) * 4
    || data.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.base64)) return null;
  const decodedSize = data.base64.length * 3 / 4 - (data.base64.endsWith('==') ? 2 : data.base64.endsWith('=') ? 1 : 0);
  if (decodedSize > MAX_EXPORT_BYTES) return null;
  const name = data.name.split(/[\\/]/).pop()!.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  if (!name || name === '.' || name === '..') return null;
  return { type: 'export', name, mime: data.mime, base64: data.base64 };
}

export function decodeBase64(value: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const length = value.length * 3 / 4 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let i = 0; i < value.length; i += 4) {
    const bits = (alphabet.indexOf(value[i]) << 18) | (alphabet.indexOf(value[i + 1]) << 12)
      | (Math.max(0, alphabet.indexOf(value[i + 2])) << 6) | Math.max(0, alphabet.indexOf(value[i + 3]));
    for (const shift of [16, 8, 0]) if (offset < length) bytes[offset++] = (bits >> shift) & 255;
  }
  return bytes;
}

// Keep this as source text: Hermes does not preserve function source for Function.toString().
const SITE_CHECK = `(() => {
  try {
    const url = new URL(location.href);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && ['www.fidelopass.com', 'fidelopass.com'].includes(url.hostname);
  } catch { return false; }
})()`;

/** Executed exclusively in our own HTTPS pages. Session tokens never cross this bridge. */
export const WEB_BRIDGE = `(() => {
  if (!${SITE_CHECK} || window.__fidelopassNative) return true;
  window.__fidelopassNative = true;
  if (document.documentElement) document.documentElement.dataset.fidelopassApp = 'true';
  const send = (payload) => window.ReactNativeWebView.postMessage(JSON.stringify(payload));
  const nativeFetch = window.fetch;
  if (nativeFetch) window.fetch = function (input, options) {
    const target = new URL(input?.url ?? input, location.href);
    const path = target.pathname.replace(/\\/+$/, '');
    if (['www.fidelopass.com', 'fidelopass.com', 'api.fidelopass.com'].includes(target.hostname)
      && (/^\\/api\\/checkout(?:\\/|$)/.test(path) || ['/api/billing/portal', '/api/billing/change-plan', '/api/billing/reactivate'].includes(path))) {
      return Promise.reject(new Error('Cette opération est indisponible dans l’application.'));
    }
    return nativeFetch.call(window, input, options);
  };
  // Use native foreground location: Android WebView does not reliably request
  // the coarse/fine permission pair required by recent Android versions.
  const positions = new Map();
  window.addEventListener('fidelopass:location', (event) => {
    const result = event.detail || {};
    const request = positions.get(result.id);
    if (!request) return;
    clearTimeout(request.timer);
    if (result.granted) {
      request.timer = setTimeout(() => {
        positions.delete(result.id);
        request.error?.({ code: 3, message: 'La recherche de position a expiré.' });
      }, request.timeout);
      return;
    }
    positions.delete(result.id);
    if (result.position) request.success(result.position);
    else request.error?.(result.error || { code: 2, message: 'Position indisponible.' });
  });
  const geolocation = navigator.geolocation || {};
  geolocation.getCurrentPosition = (success, error, options = {}) => {
    if (typeof success !== 'function') throw new TypeError('Un callback est requis.');
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
    const timeout = Number.isFinite(options.timeout) ? Math.min(60000, Math.max(1000, options.timeout)) : 30000;
    const timer = setTimeout(() => {
      positions.delete(id);
      error?.({ code: 3, message: 'La demande de localisation a expiré.' });
    }, 120000);
    positions.set(id, { success, error, timer, timeout });
    send({ type: 'location', id, highAccuracy: options.enableHighAccuracy === true,
      maximumAge: Number.isFinite(options.maximumAge) ? Math.min(300000, Math.max(0, options.maximumAge)) : 0 });
  };
  if (!navigator.geolocation) Object.defineProperty(navigator, 'geolocation', { value: geolocation });
  const ready = () => {
    document.documentElement.dataset.fidelopassApp = 'true';
    const style = document.createElement('style');
    style.textContent = 'body { overscroll-behavior-y: none; } html.dashboard nav.fixed.bottom-0 { display: none !important; } html.dashboard main { padding-bottom: 12px !important; } #plans-manage-btn, #plans-payment-btn, #plans-upgrade-btn, #plans-reactivate-btn, #branding-upgrade-msg, a[href^="/pricing"], a[href^="/abonnement"], p:has(> a[href="/register"]), #apple-login-btn, #google-login-btn { display: none !important; }';
    document.head.appendChild(style);
    const point = document.getElementById('dashboard-point-vente-select-mobile');
    if (point) {
      const reportPoint = () => send({
        type: 'active-point',
        name: point.value ? point.selectedOptions[0]?.textContent?.trim().slice(0, 120) || null : null,
      });
      new MutationObserver(reportPoint).observe(point, { childList: true });
      point.addEventListener('change', reportPoint);
      reportPoint();
    }
    send({ type: 'ready' });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();

  let exporting = false;
  const download = async (href, name) => {
    if (exporting) return;
    exporting = true;
    try {
      const url = new URL(href, location.href);
      if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== location.origin) {
        throw new Error('Ce fichier doit être ouvert depuis son site d’origine.');
      }
      const response = await fetch(url.href, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Téléchargement indisponible.');
      const blob = await response.blob();
      if (blob.size > ${MAX_EXPORT_BYTES}) throw new Error('Le fichier dépasse la limite de 10 Mo.');
      const mime = blob.type.split(';')[0] || 'text/plain';
      const reader = new FileReader();
      reader.onload = () => send({ type: 'export', name: name || 'fidelopass-export', mime, base64: String(reader.result).split(',')[1] });
      reader.onerror = () => send({ type: 'error', message: 'Impossible de préparer le fichier.' });
      reader.readAsDataURL(blob);
    } catch (error) { send({ type: 'error', message: error.message }); }
    finally { exporting = false; }
  };
  const needsDownload = (anchor) => anchor.hasAttribute('download') || /^(blob:|data:)/.test(anchor.href);
  window.addEventListener('fidelopass:download', (event) => {
    if (typeof event.detail === 'string') void download(event.detail, 'fidelopass-export');
  });
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (needsDownload(this)) { void download(this.href, this.download); return; }
    return originalClick.call(this);
  };
  // jsPDF/FileSaver dispatch a click on a detached anchor rather than calling .click().
  const originalDispatch = HTMLAnchorElement.prototype.dispatchEvent;
  HTMLAnchorElement.prototype.dispatchEvent = function (event) {
    if (event.type === 'click' && needsDownload(this)) { void download(this.href, this.download); return false; }
    return originalDispatch.call(this, event);
  };
  document.addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!anchor) return;
    if (needsDownload(anchor)) { event.preventDefault(); void download(anchor.href, anchor.download); }
    else if (anchor.target === '_blank') { event.preventDefault(); location.assign(anchor.href); }
  }, true);
  window.open = (url) => { if (url) location.assign(new URL(url, location.href).href); return null; };
  true;
})(); true;`;

export function scanScript(code: string, id: number): string {
  return `(() => {
    if (!${SITE_CHECK} || location.pathname !== '/dashboard/scan') return;
    const id = ${id};
    if (window.__fidelopassLastScan === id) return;
    window.__fidelopassLastScan = id;
    const deadline = Date.now() + 8000;
    const deliver = () => {
      if (window.__fidelopassLastScan !== id) return;
      const event = new CustomEvent('fidelopass:scan', {
        cancelable: true, detail: ${JSON.stringify(code)},
      });
      const accepted = !window.dispatchEvent(event);
      if (!accepted && Date.now() < deadline) { setTimeout(deliver, 150); return; }
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'scan-delivery', id, accepted }));
    };
    deliver();
  })(); true;`;
}

export function locationResultScript(requestUrl: string, id: string, result: object): string {
  return `(() => {
    if (!${SITE_CHECK} || location.href.split('#')[0] !== ${JSON.stringify(requestUrl.split('#')[0])}) return;
    window.dispatchEvent(new CustomEvent('fidelopass:location', { detail: ${JSON.stringify({ ...result, id })} }));
  })(); true;`;
}
