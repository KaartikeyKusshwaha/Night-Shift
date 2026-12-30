import { after } from 'next/server';
import { createAi, settingsFromEnv, type AiSettings } from './ai.ts';
import { background, stalled } from './background.ts';
import type { Tools } from './crew/types.ts';
import { localPostgres, postgres, type Db } from './db.ts';
import { readSite } from './fetch-site.ts';
import { n8nSender } from './outbox.ts';
import { Refused, type Config } from './service.ts';

type Server = { db: Db; tools: Tools; settings: AiSettings; config: Config; kick: (began?: number) => void; rescue: () => void; wakeN8n: () => void };
const store = globalThis as typeof globalThis & { nightShift?: Promise<Server> };

async function start(): Promise<Server> {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is missing');
  const db = url ? postgres(url) : await localPostgres('data/pg');
  const settings = settingsFromEnv(), tools: Tools = { ai: createAi(db, settings), readSite };
  const perDay = Number(process.env.ENQUIRIES_PER_DAY) || 40;
  const config: Config = { perDay, allowedEmails: (process.env.ALLOWED_EMAILS ?? '').toLowerCase().split(',').map(e => e.trim()).filter(Boolean), origin: process.env.PUBLIC_ORIGIN || (process.env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL) || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3200' };
  const send = n8nSender(process.env.N8N_URL, process.env.N8N_SECRET);

  const work = (began?: number) => background(db, tools, process.env.N8N_URL ? send : null, began).catch(e => console.error('Background work:', e instanceof Error ? e.message : 'unknown'));
  // `after` keeps the server alive until the work is done, even though the visitor already has the reply.
  const kick = (began?: number) => after(() => work(began));
  const rescue = () => after(async () => { if (await stalled(db, !!process.env.N8N_URL).catch(() => false)) await work(); });
  // A sleeping n8n can need several minutes, so it is woken when the owner arrives, not when they approve.
  let woken = 0;
  const wakeN8n = () => {
    if (!process.env.N8N_URL || Date.now() - woken < 5 * 60_000) return;
    woken = Date.now();
    after(() => fetch(new URL('/healthz', process.env.N8N_URL), { signal: AbortSignal.timeout(10_000) }).catch(() => {}));
  };
  return { db, tools, settings, config, kick, rescue, wakeN8n };
}
export const server = () => (store.nightShift ??= start().catch(e => { store.nightShift = undefined; throw e; }));

/** Vercel and Render's Cloudflare set these headers themselves. Elsewhere a visitor could fake them. */
export const visitorOf = (request: Request) => (process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for') : process.env.RENDER === 'true' ? request.headers.get('cf-connecting-ip') : null) ?? 'local';

export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === request.headers.get('host'); } catch { return false; }
}

/** Runs a request handler and turns expected refusals into clear messages. */
export async function reply(work: () => Promise<unknown>): Promise<Response> {
  try { return Response.json(await work() ?? { ok: true }, { headers: { 'Cache-Control': 'no-store' } }); } catch (e) {
    if (e instanceof Refused) return Response.json({ error: e.message }, { status: e.status });
    console.error('Request failed:', e instanceof Error ? e.message : 'unknown');
    return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
export async function body(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 20_000) throw new Refused('That is too long.', 413);
  try { const parsed = JSON.parse(text); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed; } catch { /* refused below */ }
  throw new Refused('The request could not be read.');
}
