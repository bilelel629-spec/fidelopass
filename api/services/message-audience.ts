// Les clients d'un point de vente qu'un message peut vraiment atteindre.
import type { createServiceClient } from '../../src/lib/supabase';
import { CUSTOMER_GROUPS, customerGroupFilter, type CustomerGroup, type InsightCarte } from './customer-insights';

type Db = ReturnType<typeof createServiceClient>;
export type WebPushSubscriptionRow = { client_id: string; carte_id: string; endpoint: string; p256dh: string; auth: string };
export type AppleRegistration = { client_id: string; push_token: string; pass_type_identifier: string };

const PAGE = 1000;
const IDS_PER_REQUEST = 150;

/** La base rend 1 000 lignes au plus : au-delà, des clients ne recevraient jamais rien. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if ((data ?? []).length < PAGE) return rows;
  }
}

export async function readAppleRegistrations(db: Db, clientIds: string[]): Promise<AppleRegistration[]> {
  const groups = Array.from({ length: Math.ceil(clientIds.length / IDS_PER_REQUEST) }, (_, index) => clientIds.slice(index * IDS_PER_REQUEST, (index + 1) * IDS_PER_REQUEST));
  const rows = await Promise.all(groups.map((ids) => readAll<AppleRegistration>((from, to) => db
    .from('apple_pass_registrations')
    .select('client_id, push_token, pass_type_identifier')
    .in('client_id', ids)
    .order('push_token')
    .order('client_id')
    .range(from, to))));
  return rows.flat();
}

export async function loadAudience(db: Db, commerceId: string, pointVenteId: string) {
  const [clients, web] = await Promise.all([
    readAll<{ id: string; google_pass_id: string | null; apple_pass_serial: string | null }>((from, to) => db
      .from('clients')
      .select('id, google_pass_id, apple_pass_serial')
      .eq('commerce_id', commerceId)
      .eq('point_vente_id', pointVenteId)
      .order('id')
      .range(from, to)),
    readAll<WebPushSubscriptionRow>((from, to) => db
      .from('web_push_subscriptions')
      .select('client_id, carte_id, endpoint, p256dh, auth')
      .eq('commerce_id', commerceId)
      .eq('point_vente_id', pointVenteId)
      .eq('enabled', true)
      .order('endpoint')
      .range(from, to)),
  ]);
  // Une carte iPhone retirée du téléphone n'est plus enregistrée : ce client ne recevrait rien.
  const apple = await readAppleRegistrations(db, clients.filter((client) => client.apple_pass_serial).map((client) => client.id));
  const webIds = new Set(web.map((row) => row.client_id));
  const google = clients.filter((client): client is typeof client & { google_pass_id: string } => Boolean(client.google_pass_id) && !webIds.has(client.id));
  return { web, google, apple, clientIds: new Set([...webIds, ...google.map((client) => client.id), ...apple.map((row) => row.client_id)]) };
}

export type Audience = Awaited<ReturnType<typeof loadAudience>>;

export async function readGroupCartes(db: Db, commerceId: string): Promise<InsightCarte[]> {
  const { data, error } = await db
    .from('cartes')
    .select('id, type, tampons_total, points_recompense, recompense_description, rewards_multi_enabled, rewards_config')
    .eq('commerce_id', commerceId);
  if (error) throw error;
  return (data ?? []) as InsightCarte[];
}

/** Ne garde que les clients joignables qui font partie du groupe en ce moment. */
export async function narrowAudience(db: Db, audience: Audience, group: CustomerGroup, cartes: InsightCarte[], commerceId: string, pointVenteId: string): Promise<Audience> {
  const filter = customerGroupFilter(group, cartes);
  const rows = filter ? await readAll<{ id: string }>((from, to) => db
    .from('clients')
    .select('id')
    .eq('commerce_id', commerceId)
    .eq('point_vente_id', pointVenteId)
    .or(filter)
    .order('id')
    .range(from, to)) : [];
  const inGroup = new Set(rows.map((row) => row.id));
  return {
    web: audience.web.filter((row) => inGroup.has(row.client_id)),
    google: audience.google.filter((client) => inGroup.has(client.id)),
    apple: audience.apple.filter((row) => inGroup.has(row.client_id)),
    clientIds: new Set([...audience.clientIds].filter((id) => inGroup.has(id))),
  };
}

export async function countGroups(db: Db, audience: Audience, commerceId: string, pointVenteId: string): Promise<Record<CustomerGroup, number>> {
  const cartes = await readGroupCartes(db, commerceId);
  const counts = await Promise.all(CUSTOMER_GROUPS.map(async (group) => [group, (await narrowAudience(db, audience, group, cartes, commerceId, pointVenteId)).clientIds.size] as const));
  return Object.fromEntries(counts) as Record<CustomerGroup, number>;
}
