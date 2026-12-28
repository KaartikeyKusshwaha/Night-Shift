import { randomUUID } from 'node:crypto';
import { AiWait } from '../ai.ts';
import type { Db, Query, Row } from '../db.ts';
import { critic, ownerFlags } from './critic.ts';
import { estimator } from './estimator.ts';
import { reception } from './reception.ts';
import { researcher } from './researcher.ts';
import type { Job, Result, Stage, State, Status, Tools } from './types.ts';

export type Enquiry = Row & {
  id: string; created_at: Date; updated_at: Date; name: string; email: string | null; message: string; website: string | null;
  status: Status; stage: Stage; state: State; lease: string | null; wait_until: Date | null; sent_at: Date | null; follow_up: string;
};
export type Clock = () => Date;
const LEASE_MS = 3 * 60_000, MAX_FAILURES = 3;
const workers: Record<Exclude<Stage, 'done'>, (job: Job, tools: Tools) => Promise<Result>> = { reception, researcher, estimator, critic };
export const jobOf = (row: Enquiry): Job => ({ message: row.message, website: row.website, createdAt: new Date(row.created_at), state: row.state });

export async function log(query: Query, enquiry: string, at: Date, worker: string, kind: string, text: string) {
  await query('INSERT INTO events(enquiry,at,worker,kind,text) VALUES ($1,$2,$3,$4,$5)', [enquiry, at, worker, kind, text]);
}

/** Takes one task. A task whose worker crashed becomes available again when its lease runs out. */
async function claim(db: Db, now: Date): Promise<Enquiry | undefined> {
  return (await db.query<Enquiry>(`UPDATE enquiries SET lease=$1, lease_until=$2 WHERE id=(
    SELECT id FROM enquiries WHERE status IN ('queued','waiting') AND (wait_until IS NULL OR wait_until<=$3) AND (lease_until IS NULL OR lease_until<=$3)
    ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, [randomUUID(), new Date(now.getTime() + LEASE_MS), now]))[0];
}

/** Runs one worker on one task and saves the result in one transaction. Returns false if there was nothing to do. */
export async function step(db: Db, tools: Tools, clock: Clock = () => new Date()): Promise<boolean> {
  const row = await claim(db, clock());
  if (!row) return false;
  const stage = row.stage as Exclude<Stage, 'done'>;
  let result: Result, wait: Date | null = null;
  try {
    result = await workers[stage](jobOf(row), tools);
    result.state = { ...result.state, failures: 0 };
  } catch (e) {
    const waiting = e instanceof AiWait, failures = row.state.failures + (waiting && !e.badAnswer ? 0 : 1);
    if (!waiting) console.error(`${stage} failed:`, e instanceof Error ? e.message : 'unknown');
    if (failures >= MAX_FAILURES) {
      const note = `The ${stage} could not finish this one.`;
      result = { stage: 'done', status: 'ready', state: { ...row.state, failures, flags: [...ownerFlags(row.state), note + ' Please check it yourself.'] }, said: [{ kind: 'problem', text: note + ' Passed to the owner.' }] };
    } else {
      wait = waiting ? e.until : new Date(clock().getTime() + 60_000);
      const text = waiting ? e.message + '.' : 'Something went wrong. Trying again shortly.';
      result = { stage, status: 'waiting', state: { ...row.state, failures }, said: row.status === 'waiting' ? [] : [{ kind: 'skip', text }] };
    }
  }
  const now = clock();
  await db.tx(async query => {
    // If another worker took over after the lease ran out, this result is dropped.
    const saved = await query('UPDATE enquiries SET stage=$1,status=$2,state=$3::jsonb,wait_until=$4,lease=NULL,lease_until=NULL,updated_at=$5 WHERE id=$6 AND lease=$7 RETURNING id', [result.stage, result.status, JSON.stringify(result.state), wait, now, row.id, row.lease]);
    if (saved.length) for (const s of result.said) await log(query, row.id, now, stage, s.kind, s.text);
  });
  return true;
}

/** When the next waiting task can be tried. */
export async function nextWork(db: Db): Promise<Date | null> {
  const rows = await db.query<{ at: Date | null }>(`SELECT min(GREATEST(COALESCE(wait_until,created_at),COALESCE(lease_until,created_at))) AS at FROM enquiries WHERE status IN ('queued','waiting')`);
  return rows[0]?.at ? new Date(rows[0].at) : null;
}
