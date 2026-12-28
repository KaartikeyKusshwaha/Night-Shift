import { createAi, settingsFromEnv, type AiSettings } from './ai.ts';
import { nextWork, step } from './crew/run.ts';
import type { Tools } from './crew/types.ts';
import { localPostgres, postgres, type Db } from './db.ts';
import { readSite } from './fetch-site.ts';
import { deliver, n8nSender, nextMail } from './outbox.ts';
import { Refused, type Config } from './service.ts';

type Server = { db: Db; tools: Tools; settings: AiSettings; config: Config; kick: () => void };
const store = globalThis as typeof globalThis & { nightShift?: Promise<Server> };
const MAX_TIMER = 10 * 60_000;

/** Runs a job until nothing is ready, then sets a timer for the next piece of work. Extra kicks while it runs cause one more pass. */
function worker(name: string, job: () => Promise<unknown>, next: () => Promise<Date | null>) {
  let running = false, again = false, timer: NodeJS.Timeout | undefined;
  const wake = (ms: number) => { clearTimeout(timer); timer = setTimeout(kick, ms); timer.unref(); };
  const kick = () => {
    again = true;
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (again) { again = false; await job(); }
        const at = await next();
        if (at && at.getTime() - Date.now() < MAX_TIMER) wake(Math.max(250, at.getTime() - Date.now()));
      } catch (e) { console.error(name, 'stopped:', e instanceof Error ? e.message : 'unknown'); wake(30_000); } finally { running = false; if (again) wake(0); }
    })();
  };
  return kick;
}

async function start(): Promise<Server> {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is missing');
  const db = url ? postgres(url) : await localPostgres('data/pg');
  const settings = settingsFromEnv(), tools: Tools = { ai: createAi(db, settings), readSite };
  const perDay = Number(process.env.ENQUIRIES_PER_DAY) || 40;
  const config: Config = { perDay, allowedEmails: (process.env.ALLOWED_EMAILS ?? '').toLowerCase().split(',').map(e => e.trim()).filter(Boolean), origin: process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3200' };
  const send = n8nSender(process.env.N8N_URL, process.env.N8N_SECRET);

  // Two separate loops, so waking a sleeping n8n never holds up the crew.
  const crew = worker('The crew', async () => { while (await step(db, tools)); mail(); }, () => nextWork(db));
  const mail = worker('The outbox', async () => { if (process.env.N8N_URL) await deliver(db, send); }, () => process.env.N8N_URL ? nextMail(db) : Promise.resolve(null));
  const kick = () => { crew(); mail(); };
  return { db, tools, settings, config, kick };
}
export const server = () => (store.nightShift ??= start().catch(e => { store.nightShift = undefined; throw e; }));

/** Render sits behind Cloudflare, which sets this header itself. Elsewhere a visitor could fake it. */
export const visitorOf = (request: Request) => (process.env.RENDER === 'true' ? request.headers.get('cf-connecting-ip') : null) ?? 'local';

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
