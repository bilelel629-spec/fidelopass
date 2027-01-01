// Ce que le commerçant lit dans la fiche client et l'historique : qui, quoi, quand.
import { countUnit, type ScannedCustomer } from './scan-progress';

export type Movement = {
  id?: string;
  client_id?: string;
  type: string;
  valeur: number;
  points_avant?: number | null;
  points_apres?: number | null;
  note?: string | null;
  created_at: string;
  clients?: { nom?: string | null; wallet_code?: string | null } | null;
};

export type Activity = { title: string; detail: string; tone: 'ajout' | 'recompense' | 'retrait' };

type Carte = {
  nom?: string | null;
  type?: 'tampons' | 'points';
  tampons_total?: number | null;
  points_recompense?: number | null;
  recompense_description?: string | null;
  rewards_multi_enabled?: boolean | null;
};

export type Customer = {
  id: string;
  nom: string | null;
  email: string | null;
  telephone: string | null;
  wallet_code: string | null;
  points_actuels: number;
  tampons_actuels: number;
  recompenses_obtenues: number;
  derniere_visite: string | null;
  created_at?: string | null;
  cartes?: Carte | Carte[] | null;
  reward_state?: ScannedCustomer['reward_state'] & { reward_catalog?: Array<{ seuil: number }> };
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
  }[char] ?? char));
}

const NOTE_LABELS: Record<string, string> = {
  'Scan caisse scannette': 'Scan caisse',
  'Scan caisse mobile': 'Scanner',
  'Ajustement manuel': 'Correction à la main',
  'Ajustement manuel : récompense reprise': 'Correction à la main, récompense reprise',
  'Récompense avis Google': 'Avis Google',
  'Bonus anniversaire automatique': 'Bonus anniversaire',
  'Récompense utilisée depuis l’onglet Clients': 'Fiche client',
  'Passage ajouté depuis l’onglet Clients': 'Fiche client',
};

export function describeMovement(movement: Movement): Activity {
  const { type } = movement;
  const note = movement.note?.trim() ?? '';
  const unit = type.endsWith('tampon') ? 'tampons' : 'points';
  const amount = countUnit(Math.abs(movement.valeur), unit);
  const plural = Math.abs(movement.valeur) > 1 ? 's' : '';

  if (type === 'recompense') {
    // Les cartes à plusieurs récompenses gardent son nom dans la note.
    const name = /^Récompense utilisée[^:]*: (.+)$/.exec(note)?.[1];
    return { title: name ? `Récompense donnée : ${name}` : 'Récompense donnée', detail: name ? '' : NOTE_LABELS[note] ?? note, tone: 'recompense' };
  }
  const detail = NOTE_LABELS[note] ?? note;
  if (type === 'reset') return { title: 'Solde remis à zéro', detail, tone: 'retrait' };
  if (type.startsWith('retrait')) return { title: `${amount} retiré${plural}`, detail, tone: 'retrait' };

  // Le solde repart de zéro quand la carte est complète : il finit donc plus bas que prévu.
  const { points_avant: before, points_apres: after } = movement;
  const completed = before != null && after != null && before + movement.valeur > after;
  return { title: `${amount} ajouté${plural}${completed ? ', récompense gagnée' : ''}`, detail, tone: 'ajout' };
}

export function balanceChange(movement: Movement): string {
  const { points_avant: before, points_apres: after } = movement;
  return before == null || after == null || before === after ? '' : `${before} → ${after}`;
}

const dayNumber = (date: Date) => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);

/** « Aujourd’hui », « Hier », puis « lundi 4 janvier » (avec l'année si elle est différente). */
export function dayLabel(value: string, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date inconnue';
  const age = dayNumber(now) - dayNumber(date);
  if (age === 0) return 'Aujourd’hui';
  if (age === 1) return 'Hier';
  return date.toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function timeLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

/** « aujourd’hui », « il y a 12 jours », « il y a 3 mois ». */
export function lastVisitLabel(value: string | null, now = new Date()): string {
  if (!value || Number.isNaN(new Date(value).getTime())) return 'Pas encore venu';
  const age = Math.max(0, dayNumber(now) - dayNumber(new Date(value)));
  if (age === 0) return 'Aujourd’hui';
  if (age === 1) return 'Hier';
  if (age < 60) return `Il y a ${age} jours`;
  if (age < 730) return `Il y a ${Math.floor(age / 30)} mois`;
  return `Il y a ${Math.floor(age / 365)} ans`;
}

/** 0612345678 ou +33612345678 → « 06 12 34 56 78 ». Les autres pays restent tels quels. */
export function formatPhone(value: string | null): string {
  const compact = (value ?? '').replace(/[\s.-]/g, '');
  const national = compact.replace(/^(\+33|0033)/, '0');
  return /^0\d{9}$/.test(national) ? national.replace(/(\d{2})(?=\d)/g, '$1 ') : compact;
}

/** Même lecture qu'à la caisse : « 3 / 10 tampons », récompenses à donner, prochaine étape. */
export function customerCard(customer: Customer): ScannedCustomer {
  const carte = (Array.isArray(customer.cartes) ? customer.cartes[0] : customer.cartes) ?? {};
  const type = carte.type ?? (customer.points_actuels > 0 ? 'points' : 'tampons');
  const isPoints = type === 'points';
  const tiers = isPoints && carte.rewards_multi_enabled === true;
  const single = isPoints ? carte.points_recompense || 100 : carte.tampons_total || 10;
  const goal = tiers ? customer.reward_state?.next_reward?.seuil ?? customer.reward_state?.reward_catalog?.at(-1)?.seuil ?? single : single;
  return {
    client: customer,
    carte: { type, reward_description: carte.recompense_description, rewards_multi_enabled: tiers },
    progress: { current: isPoints ? customer.points_actuels : customer.tampons_actuels, goal, label: type },
    reward_state: customer.reward_state ?? null,
  };
}

/** Fichier lisible par Excel en français : accents, colonnes, et aucune cellule prise pour une formule. */
export function toCsv(rows: Array<Array<string | number>>): string {
  const cell = (value: string | number) => {
    const text = String(value);
    return `"${(typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}`;
}

const TONES = {
  ajout: ['+', 'bg-sky-100 text-sky-800'],
  recompense: ['🎁', 'bg-emerald-100'],
  retrait: ['−', 'bg-slate-200 text-slate-700'],
} as const;

/** Une ligne de passage ; `withDay` quand la liste n'est pas déjà rangée par jour. */
export function movementRow(movement: Movement, withCustomer: boolean, withDay = !withCustomer): string {
  const activity = describeMovement(movement);
  const [sign, colors] = TONES[activity.tone];
  const name = movement.clients?.nom || 'Client sans prénom';
  const change = balanceChange(movement);
  const when = `${withDay ? `${dayLabel(movement.created_at)}, ` : ''}${timeLabel(movement.created_at)}`;
  const context = [withCustomer ? activity.title : '', activity.detail, withDay ? when : ''].filter(Boolean).join(' · ');
  return `
    <span aria-hidden="true" class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-bold ${colors}">${sign}</span>
    <span class="min-w-0 flex-1">
      <span class="block break-words text-sm font-bold text-slate-900">${escapeHtml(withCustomer ? name : activity.title)}</span>
      <span class="block break-words text-sm text-slate-600">${escapeHtml(context)}</span>
    </span>
    <span class="shrink-0 text-right">
      ${withDay ? '' : `<span class="block text-sm text-slate-600">${escapeHtml(when)}</span>`}
      ${change ? `<span class="block font-mono text-xs text-slate-500" title="Solde avant et après">${escapeHtml(change)}</span>` : ''}
    </span>`;
}
