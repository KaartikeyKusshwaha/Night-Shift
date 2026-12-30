import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';

export type Row = Record<string, unknown>;
export type Query = <T extends Row = Row>(text: string, params?: unknown[]) => Promise<T[]>;
export type Db = { query: Query; tx: <T>(work: (query: Query) => Promise<T>) => Promise<T> };

const tables = [
  `CREATE TABLE IF NOT EXISTS enquiries(
    id uuid PRIMARY KEY, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, source text NOT NULL,
    name text NOT NULL, email text, message text NOT NULL, website text, hash text NOT NULL,
    status text NOT NULL, stage text NOT NULL, state jsonb NOT NULL,
    lease uuid, lease_until timestamptz, wait_until timestamptz, sent_at timestamptz, follow_up text NOT NULL DEFAULT 'none')`,
  `CREATE INDEX IF NOT EXISTS enquiries_work ON enquiries(status, wait_until)`,
  `CREATE INDEX IF NOT EXISTS enquiries_hash ON enquiries(hash)`,
  `CREATE TABLE IF NOT EXISTS events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, enquiry uuid NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE, at timestamptz NOT NULL, worker text NOT NULL, kind text NOT NULL, text text NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS events_enquiry ON events(enquiry, id)`,
  `CREATE TABLE IF NOT EXISTS outbox(id uuid PRIMARY KEY, enquiry uuid REFERENCES enquiries(id) ON DELETE CASCADE, kind text NOT NULL, dedupe text NOT NULL UNIQUE, payload jsonb NOT NULL, status text NOT NULL, attempts integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL, error text, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS limits(key text PRIMARY KEY, count bigint NOT NULL)`,
];

/** Tables are created on first use, so a new database needs no manual step. */
function withTables(raw: Db): Db {
  let ready: Promise<unknown> | undefined;
  const prepare = () => (ready ??= (async () => { for (const t of tables) await raw.query(t); })().catch(e => { ready = undefined; throw e; }));
  return {
    query: async (text, params) => { await prepare(); return raw.query(text, params); },
    tx: async work => { await prepare(); return raw.tx(work); },
  };
}

export function postgres(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 5, idleTimeoutMillis: 5_000 });
  // Closes idle connections before Vercel pauses the app, so it never wakes up with dead ones.
  attachDatabasePool(pool);
  pool.on('error', e => console.error('Database connection dropped:', e.message));
  return withTables({
    query: async <T extends Row>(text: string, params?: unknown[]) => (await pool.query(text, params)).rows as T[],
    tx: async work => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(async <T extends Row>(text: string, params?: unknown[]) => (await client.query(text, params)).rows as T[]);
        await client.query('COMMIT');
        return result;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    },
  });
}

/** Postgres inside the process, for tests and local work only. */
export async function localPostgres(folder?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(folder);
  return withTables({
    query: async <T extends Row>(text: string, params?: unknown[]) => (await lite.query<T>(text, params)).rows,
    tx: work => lite.transaction(t => work(async <T extends Row>(text: string, params?: unknown[]) => (await t.query<T>(text, params)).rows)) as never,
  });
}

/** Adds to a counter only if it stays within the cap. One statement, so two requests can't both take the last place. */
export async function reserve(query: Query, key: string, amount: number, cap: number): Promise<boolean> {
  if (amount <= 0 || amount > cap) return false;
  const rows = await query('INSERT INTO limits(key,count) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET count=limits.count+excluded.count WHERE limits.count+excluded.count<=$3 RETURNING count', [key, amount, cap]);
  return rows.length > 0;
}
export async function counter(query: Query, key: string): Promise<number> {
  return Number((await query('SELECT count FROM limits WHERE key=$1', [key]))[0]?.count ?? 0);
}
export async function setCounter(query: Query, key: string, value: number) {
  await query('INSERT INTO limits(key,count) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET count=excluded.count', [key, value]);
}
