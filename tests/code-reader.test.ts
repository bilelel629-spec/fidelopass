import assert from 'node:assert/strict';
import test from 'node:test';
import { createReadCheck } from '../src/lib/code-reader';
import { scanErrorText } from '../src/lib/scan-errors';

test('un code Fidelopass est accepté dès la première lecture', () => {
  const check = createReadCheck();
  assert.equal(check('FID-ABC12345'), 'FID-ABC12345');
  assert.equal(check('https://exemple.test/?code=FID-ABC12345'), 'https://exemple.test/?code=FID-ABC12345');
  assert.equal(check('3f2b8c1e-5a77-4c0e-9d3b-0a1b2c3d4e5f'), '3f2b8c1e-5a77-4c0e-9d3b-0a1b2c3d4e5f');
});

test('un code inhabituel doit être lu deux fois de suite', () => {
  const check = createReadCheck();
  assert.equal(check('1ù*'), null);
  assert.equal(check(null), null);
  assert.equal(check('AUTRE'), null);
  assert.equal(check('AUTRE'), 'AUTRE');
});

test('les refus du serveur disent quoi faire', () => {
  assert.match(scanErrorText(403, 'Ce pass appartient à un autre point de vente.'), /Changez de point de vente/);
  assert.match(scanErrorText(403, 'Ce pass n’appartient pas à ce commerce.'), /pas une carte de votre commerce/);
  assert.match(scanErrorText(404), /par son nom/);
  assert.match(scanErrorText(401), /Reconnectez-vous/);
  assert.equal(scanErrorText(400, 'Code scanné trop long ou invalide.'), 'Code scanné trop long ou invalide.');
  assert.match(scanErrorText(500), /réessayer/);
});
