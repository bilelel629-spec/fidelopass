import { once } from 'node:events';
import { createServer } from 'node:http';

export type Row = Record<string, any>;
export type Write = { method: string; path: string; body: any };

/** Filtre « or » : ce qui n'est pas reconnu laisse passer la ligne. */
function matchesOr(row: Row, filter: string): boolean {
  const parts: string[] = [];
  let depth = 0;
  for (const char of filter) {
    if (char === ',' && depth === 0) { parts.push(''); continue; }
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    parts[Math.max(0, parts.length - 1)] = (parts.at(-1) ?? '') + char;
  }
  return parts.some((part) => matchesOne(row, part));
}
function matchesOne(row: Row, part: string): boolean {
  if (part.startsWith('and(')) return part.slice(4, -1).split(',').every((item) => matchesOne(row, item));
  const [, field, operator, value] = /^(\w+)\.(is|eq|cs|lt|gt|gte)\.(.*)$/.exec(part) ?? [];
  if (!field) return true;
  const own = row[field];
  if (operator === 'is') return own == null;
  if (own == null) return false;
  if (operator === 'eq') return String(own) === value;
  if (operator === 'cs') return own.includes(value!.slice(1, -1));
  const [left, right] = typeof own === 'number' ? [own, Number(value)] : [String(own), value!];
  return operator === 'lt' ? left < right : operator === 'gt' ? left > right : left >= right;
}

/** Supabase simulé : filtres « eq », comptes, et journal de toutes les écritures reçues. */
export async function fakeSupabase(tables: Record<string, Row[]>, users: Row[], tokens: Record<string, string>) {
  const writes: Write[] = [];
  const state = {
    writes, failUserLookup: false,
    /** Conserve les modifications, comme une vraie base. */
    persist: false,
    /** Renvoie une erreur de base pour refuser cette écriture. */
    refuse: (_write: Write): { code: string; message: string } | null => null,
    /** Lectures demandées, filtres compris. */
    reads: [] as { table: string; query: URLSearchParams }[],
    close: () => { server.close(); } };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const send = (status: number, value: unknown) =>
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(value === undefined ? '' : JSON.stringify(value));
    const method = request.method!;
    if (method !== 'GET' && method !== 'HEAD') writes.push({ method, path: url.pathname, body });

    if (url.pathname === '/auth/v1/user') {
      const user = users.find((item) => item.id === tokens[(request.headers.authorization ?? '').slice(7)]);
      return user ? send(200, user) : send(401, { code: 401, msg: 'invalid' });
    }
    if (url.pathname === '/auth/v1/admin/users' && method === 'GET') return state.failUserLookup ? send(500, { code: 500, msg: 'panne' }) : send(200, { users });
    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      const user = users.find((item) => url.pathname.endsWith(item.id));
      return user ? send(200, user) : send(404, { code: 404, msg: 'not found' });
    }
    if (url.pathname.startsWith('/auth/')) return send(400, { code: 400, msg: 'refusé par la simulation' });

    const table = url.pathname.replace('/rest/v1/', '');
    const refused = method === 'GET' || method === 'HEAD' ? null : state.refuse({ method, path: table, body });
    if (refused) return send(refused.code === '23505' ? 409 : 400, refused);
    if (method === 'GET') state.reads.push({ table, query: url.searchParams });
    let rows: Row[];
    if (method === 'POST') {
      rows = [body].flat().map((row: Row) => ({ id: `new-${table}-${writes.length}`, ...row }));
      (tables[table] ??= []).push(...rows);
    } else {
      rows = (tables[table] ?? []).filter((row) => [...url.searchParams].every(([key, value]) =>
        key === 'or' ? matchesOr(row, value.slice(1, -1))
          : value === 'is.null' ? row[key] == null
          : value.startsWith('in.(') ? value.slice(4, -1).split(',').includes(String(row[key]))
          : !value.startsWith('eq.') || String(row[key]) === value.slice(3)));
      if (method === 'GET' && url.searchParams.has('limit')) {
        const start = Number(url.searchParams.get('offset') ?? 0);
        rows = rows.slice(start, start + Number(url.searchParams.get('limit')));
      }
      if (method === 'PATCH') rows = rows.map((row) => (state.persist ? Object.assign(row, body) : { ...row, ...body }));
      if (method === 'DELETE' && state.persist) tables[table] = tables[table]!.filter((row) => !rows.includes(row));
    }
    if ((request.headers.accept ?? '').includes('pgrst.object')) {
      return rows.length === 1 ? send(200, rows[0]) : send(406, { code: 'PGRST116', details: `${rows.length} rows`, message: 'not single' });
    }
    return send(200, rows);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  Object.assign(process.env, {
    SUPABASE_URL: base, PUBLIC_SUPABASE_URL: base, SUPABASE_ANON_KEY: 'fixture', PUBLIC_SUPABASE_ANON_KEY: 'fixture',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture', STRIPE_SECRET_KEY: 'sk_test_fixture', BREVO_API_KEY: '', NODE_ENV: 'test',
  });
  return state;
}

export const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
