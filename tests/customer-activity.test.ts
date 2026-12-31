import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balanceChange, customerCard, dayLabel, describeMovement, formatPhone, lastVisitLabel, toCsv, type Customer } from '../src/lib/customer-activity';
import { availableRewards, nextRewardText, progressText } from '../src/lib/scan-progress';

const move = (type: string, valeur: number, before: number | null, after: number | null, note: string | null = null) =>
  ({ type, valeur, points_avant: before, points_apres: after, note, created_at: '2026-12-31T10:00:00Z' });

test('chaque mouvement se lit en clair', () => {
  assert.equal(describeMovement(move('ajout_tampon', 1, 3, 4)).title, '1 tampon ajouté');
  assert.equal(describeMovement(move('ajout_points', 20, 40, 60)).title, '20 points ajoutés');
  assert.equal(describeMovement(move('ajout_tampon', 1, 9, 0)).title, '1 tampon ajouté, récompense gagnée');
  assert.deepEqual(describeMovement(move('retrait_tampon', 2, 3, 1, 'Ajustement manuel')), { title: '2 tampons retirés', detail: 'Correction à la main', tone: 'retrait' });
  assert.equal(describeMovement(move('recompense', 50, 60, 10, 'Récompense utilisée via scan caisse : Une boisson')).title, 'Récompense donnée : Une boisson');
  assert.deepEqual(describeMovement(move('recompense', 1, 0, 0, 'Récompense utilisée depuis l’onglet Clients')), { title: 'Récompense donnée', detail: 'Fiche client', tone: 'recompense' });
  assert.equal(balanceChange(move('ajout_tampon', 1, 3, 4)), '3 → 4');
  assert.equal(balanceChange(move('recompense', 1, 4, 4)), '');
});

test('les dates sont relatives au jour, pas aux 24 dernières heures', () => {
  const now = new Date(2027, 0, 2, 0, 30);
  assert.equal(dayLabel(new Date(2027, 0, 1, 23, 50).toISOString(), now), 'Hier');
  assert.equal(dayLabel(new Date(2026, 11, 28, 12).toISOString(), now), 'lundi 28 décembre 2026');
  assert.equal(lastVisitLabel(new Date(2026, 11, 21, 23).toISOString(), now), 'Il y a 12 jours');
  assert.equal(lastVisitLabel(new Date(2026, 9, 1).toISOString(), now), 'Il y a 3 mois');
  assert.equal(lastVisitLabel(null, now), 'Pas encore venu');
});

test('la fiche lit la carte du client comme à la caisse', () => {
  const base: Customer = { id: 'a', nom: 'Marie', email: null, telephone: null, wallet_code: null, points_actuels: 0, tampons_actuels: 3, recompenses_obtenues: 1, derniere_visite: null, cartes: { type: 'tampons', tampons_total: 8, recompense_description: '1 café offert' } };
  assert.equal(progressText(customerCard(base)), '3 / 8 tampons');
  assert.equal(nextRewardText(customerCard(base)), 'Encore 5 tampons avant : 1 café offert');
  assert.deepEqual(availableRewards(customerCard(base)), [{ label: '1 café offert', count: 1 }]);
  const tiers = customerCard({ ...base, points_actuels: 120, recompenses_obtenues: 0, cartes: { type: 'points', rewards_multi_enabled: true }, reward_state: { available_rewards: [{ seuil: 50, recompense: 'Boisson' }, { seuil: 100, recompense: 'Repas' }], next_reward: null, reward_catalog: [{ seuil: 50 }, { seuil: 100 }] } });
  assert.equal(progressText(tiers), '120 / 100 points');
  assert.equal(availableRewards(tiers).length, 2);
});

test('téléphone et fichier Excel', () => {
  assert.equal(formatPhone('+33612345678'), '06 12 34 56 78');
  assert.equal(formatPhone('0612345678'), '06 12 34 56 78');
  assert.equal(formatPhone('+32470123456'), '+32470123456');
  assert.equal(toCsv([['Nom', 'Solde'], ['=SOMME(A1)', 3], ['Zoé "Z"', -1]]), '\uFEFF"Nom";"Solde"\r\n"\'=SOMME(A1)";"3"\r\n"Zoé ""Z""";"-1"');
});
