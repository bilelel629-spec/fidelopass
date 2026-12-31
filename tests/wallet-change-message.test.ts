import assert from 'node:assert/strict';
import test from 'node:test';
import { getWalletChangeMessages } from '../api/services/wallet-change-message';

const stamps = { type: 'tampons', tampons_total: 10 };
const points = { type: 'points', points_recompense: 100 };

test('annonce le tampon gagné avec le prénom et le reste à faire', () => {
  assert.equal(
    getWalletChangeMessages(stamps, { nom: 'Camille Martin', tampons_actuels: 5 }, 0).solde,
    '🎉 Nouveau tampon, Camille ! Vous en êtes à %@. Plus que 5 avant votre récompense.',
  );
  assert.equal(
    getWalletChangeMessages(stamps, { nom: null, tampons_actuels: 9 }, 0).solde,
    '🎉 Nouveau tampon ! Vous en êtes à %@. Plus que 1 avant votre récompense.',
  );
});

test('distingue la récompense gagnée, en attente, utilisée et la remise à zéro', () => {
  const unlocked = getWalletChangeMessages(stamps, { nom: 'Camille', tampons_actuels: 0 }, 1).solde;
  assert.match(unlocked, /récompense est débloquée/);
  const waiting = getWalletChangeMessages(stamps, { nom: 'Camille', tampons_actuels: 1 }, 1).solde;
  assert.match(waiting, /Nouveau tampon.*récompense vous attend/);
  assert.match(getWalletChangeMessages(stamps, { tampons_actuels: 3 }, 0).recompensesDisponibles, /Récompense utilisée/);
  assert.equal(getWalletChangeMessages(stamps, { tampons_actuels: 3 }, 2).recompensesDisponibles, 'Récompenses disponibles : %@.');
  assert.doesNotMatch(getWalletChangeMessages(stamps, { tampons_actuels: 0 }, 0).solde, /tampon|Bravo/);
});

test('les points annoncent un solde, vrai aussi après une dépense', () => {
  assert.equal(
    getWalletChangeMessages(points, { nom: 'Camille', points_actuels: 40 }, 0).solde,
    '🎉 Merci Camille ! Votre solde de points : %@. Plus que 60 avant votre récompense.',
  );
  assert.match(getWalletChangeMessages(points, { points_actuels: 40 }, 0, 5).solde, /Plus que 5 /);
});

test('garde toujours exactement un repère Apple, même avec un nom piégé', () => {
  for (const carte of [stamps, points]) for (const score of [0, 1, 9, 10, 150]) for (const rewards of [0, 1, 3]) {
    for (const nom of [null, '', '  ', '%@ 100%', 'Éloïse']) {
      const messages = getWalletChangeMessages(carte, { nom, tampons_actuels: score, points_actuels: score }, rewards);
      for (const text of Object.values(messages)) assert.deepEqual(text.match(/%.?/g), ['%@'], text);
    }
  }
});

test('un retrait fait par le commerçant ne fête ni tampon ni récompense utilisée', () => {
  const messages = getWalletChangeMessages(stamps, { nom: 'Camille', tampons_actuels: 3 }, 0, undefined, true);
  assert.equal(messages.solde, 'Votre solde a été corrigé : %@.');
  assert.equal(messages.recompensesDisponibles, 'Récompenses disponibles : %@.');
});
