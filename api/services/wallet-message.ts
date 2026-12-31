// Le message montré sur la carte d'un client : le dernier qui lui était vraiment destiné.

/** Messages partis tout seuls vers quelques clients, jamais vers tout le monde. */
export const PERSONAL_MESSAGE_TYPES = ['birthday_auto', 'review_auto'] as const;

/** Filtre de la base : les messages pour tous, et ceux envoyés à ce client. Un envoi ciblé reste invisible pour les autres. */
export const sentToEveryoneOr = (clientId: string) => `destinataires.is.null,destinataires.cs.{${clientId}}`;

type Message = { titre: string; message: string; type?: string | null; created_at: string };
type Recipient = { date_naissance?: string | null; created_at?: string | null };

const MINUTE = 60_000;
const parisDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });

export function isMessageFor(message: Pick<Message, 'type' | 'created_at'>, client: Recipient): boolean {
  if (message.type === 'birthday_auto') {
    return Boolean(client.date_naissance) && client.date_naissance!.slice(5, 10) === parisDay.format(new Date(message.created_at)).slice(5);
  }
  if (message.type === 'review_auto') {
    // Envoyé une heure après l'inscription, par un passage toutes les cinq minutes.
    const wait = Date.parse(message.created_at) - Date.parse(client.created_at ?? '');
    return wait >= 59 * MINUTE && wait <= 70 * MINUTE;
  }
  return true;
}

/** `messages` : du plus récent au plus ancien. */
export function latestMessageFor<T extends Message>(messages: T[] | null | undefined, client: Recipient | null | undefined): T | null {
  return (messages ?? []).find((message) => isMessageFor(message, client ?? {})) ?? null;
}
