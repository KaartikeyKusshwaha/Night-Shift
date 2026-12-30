import { randomUUID } from 'node:crypto';
import type { Db, Query } from './db.ts';

export type Message = { kind: 'email'; to: string; subject: string; text: string } | { kind: 'telegram'; text: string };
export type Delivery = 'sent' | 'retry' | 'unsure';
export type Sender = (id: string, message: Message) => Promise<{ outcome: Delivery; note: string }>;
const MAX_ATTEMPTS = 10, STUCK_MS = 5 * 60_000;

/** The same dedupe key can be queued only once, so a double click or a restart can't create a second message. */
export async function enqueue(query: Query, now: Date, dedupe: string, message: Message, enquiry: string | null, held = false): Promise<boolean> {
  const rows = await query('INSERT INTO outbox(id,enquiry,kind,dedupe,payload,status,next_at,created_at,updated_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$7,$7) ON CONFLICT(dedupe) DO NOTHING RETURNING id', [randomUUID(), enquiry, message.kind, dedupe, JSON.stringify(message), held ? 'held' : 'pending', now]);
  return rows.length > 0;
}

export async function deliver(db: Db, send: Sender, clock: () => Date = () => new Date(), stop: () => boolean = () => false): Promise<number> {
  // A crash in the middle of sending leaves us unsure, so a person decides. It is never sent again automatically.
  await db.query(`UPDATE outbox SET status='unsure',error='The app stopped while sending.',updated_at=$1 WHERE status='sending' AND updated_at<$2`, [clock(), new Date(clock().getTime() - STUCK_MS)]);
  let count = 0;
  for (; count < 50 && !stop(); count++) {
    const now = clock();
    const row = (await db.query<{ id: string; payload: Message; attempts: number; enquiry: string | null; dedupe: string }>(`UPDATE outbox SET status='sending',attempts=attempts+1,updated_at=$1 WHERE id=(SELECT id FROM outbox WHERE status='pending' AND next_at<=$1 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, [now]))[0];
    if (!row) break;
    const { outcome, note } = await send(row.id, row.payload).catch(() => ({ outcome: 'unsure' as const, note: 'Sending ended with an unknown error.' }));
    const status = outcome === 'sent' ? 'sent' : outcome === 'unsure' ? 'unsure' : row.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
    const at = clock();
    await db.tx(async query => {
      await query('UPDATE outbox SET status=$1,error=$2,next_at=$3,updated_at=$4 WHERE id=$5', [status, outcome === 'sent' ? null : note, new Date(at.getTime() + 30_000 * 2 ** (row.attempts - 1)), at, row.id]);
      if (status === 'sent' && row.enquiry && row.dedupe.startsWith('quote:')) await query('UPDATE enquiries SET sent_at=$1 WHERE id=$2', [at, row.enquiry]);
    });
  }
  return count;
}

export async function nextMail(db: Db): Promise<Date | null> {
  const at = (await db.query<{ at: Date | null }>(`SELECT min(next_at) AS at FROM outbox WHERE status='pending'`))[0]?.at;
  return at ? new Date(at) : null;
}

/** Hands messages to n8n. It wakes n8n first, so a sleeping server never swallows a message. */
export function n8nSender(base: string | undefined, secret: string | undefined, send: typeof fetch = fetch, patience = 90_000): Sender {
  return async (id, message) => {
    if (!base || !secret) return { outcome: 'retry', note: 'n8n is not connected yet.' };
    // Plain /healthz says ok too early: n8n then answers every request with a 200 "starting up" page.
    for (const until = Date.now() + patience; ;) {
      const ready = await send(new URL('/healthz/readiness', base), { signal: AbortSignal.timeout(Math.max(1, until - Date.now())) }).then(r => r.ok, () => false);
      if (ready) break;
      if (Date.now() + 5_000 >= until) return { outcome: 'retry', note: 'n8n is still waking up.' };
      await new Promise(done => setTimeout(done, 5_000));
    }
    try {
      const response = await send(new URL(`/webhook/night-shift-${message.kind}`, base), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Night-Shift': secret }, body: JSON.stringify({ id, ...message }), signal: AbortSignal.timeout(45_000) });
      if (response.ok) {
        const body = await response.json().catch(() => null) as { sent?: boolean; id?: string } | null;
        return body?.sent === true && body.id === id ? { outcome: 'sent', note: '' } : { outcome: 'unsure', note: 'n8n answered without confirming the message.' };
      }
      // These answers mean the workflow never started.
      if ([401, 403, 404].includes(response.status)) return { outcome: 'retry', note: `n8n refused the message (${response.status}).` };
      // n8n sends exactly this before it looks at the workflow, when its own database connection drops for a moment.
      if (response.status === 503 && (await response.text().catch(() => '')).includes('Database is not ready')) return { outcome: 'retry', note: 'n8n lost its database for a moment.' };
      return { outcome: 'unsure', note: `n8n answered with error ${response.status}.` };
    } catch { return { outcome: 'unsure', note: 'n8n did not answer in time.' }; }
  };
}
