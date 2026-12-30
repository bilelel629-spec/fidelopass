import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveScannedText, type ScannedKey } from '../src/lib/scanner-keyboard';

// Touches relevées avec une vraie scannette 2D USB sur un Mac en clavier français.
const keys = (list: string): ScannedKey[] =>
  list.split(' ').map((code) => ({ code: code.replace('+', ''), shift: code.startsWith('+') }));

test('QR code lu en clavier français', () => {
  const read = keys('+KeyF +KeyI +KeyD Minus Digit1 +KeyE Digit2 +KeyF Digit4 Digit5 Digit6 Digit8');
  assert.equal(resolveScannedText("FID)&EéF'(§!", read), 'FID-1E2F4568');
});

test('code-barres lu en clavier français', () => {
  const read = keys('+KeyF +KeyI +KeyD Minus Digit9 +KeyA Digit0 +KeyB Digit7 +KeyC Digit3 +KeyD');
  assert.equal(resolveScannedText('FID)çQàBèC"D', read), 'FID-9A0B7C3D');
});

test('lien scanné en clavier français', () => {
  const read = keys('KeyH KeyT KeyT KeyP KeyS +Semicolon Slash Slash KeyA Period KeyF KeyR Slash +Slash KeyC KeyO KeyD KeyE Equal KeyM');
  assert.equal(resolveScannedText('httpsM==q:fr=+code-,', read), 'https://a.fr/?code=m');
});

test('un code déjà correct reste inchangé', () => {
  // Scannette réglée en français, ou code tapé à la main : les touches ne doivent pas primer.
  const read = keys('+KeyF +KeyI +KeyD Equal +Digit9 +KeyQ +Digit0 +KeyB');
  assert.equal(resolveScannedText('FID-9A0B', read), 'FID-9A0B');
  assert.equal(resolveScannedText('FID-9A0B', []), 'FID-9A0B');
});

test('un texte inconnu reste tel que saisi', () => {
  assert.equal(resolveScannedText('bonjour', keys('KeyB KeyO KeyN KeyJ KeyO KeyU KeyR')), 'bonjour');
  assert.equal(resolveScannedText('', []), '');
});
