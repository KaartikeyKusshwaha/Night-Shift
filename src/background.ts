import type { Db } from './db.ts';
import { nextWork, step } from './crew/run.ts';
import type { Tools } from './crew/types.ts';
import { deliver, nextMail, type Sender } from './outbox.ts';

/**
 * Vercel stops a request after 300 seconds, so nothing may start that could still be running then.
 * One crew step can take about 80 seconds. One message can take 135 seconds when n8n is asleep.
 */
const CREW_MS = 200_000, MAIL_MS = 150_000, LOOK_AGAIN_MS = 5_000, STALLED_MS = 5_000;
export type Time = { now: () => number; sleep: (ms: number) => Promise<unknown> };
const real: Time = { now: Date.now, sleep: ms => new Promise(done => setTimeout(done, ms)) };

/** Does work until nothing is due. Waits for work that is due soon, but never starts any after `until`. */
export async function drain(work: () => Promise<boolean>, next: () => Promise<Date | null>, until: number, time: Time = real) {
  while (time.now() < until) {
    if (await work()) continue;
    const at = (await next())?.getTime();
    if (at === undefined || at >= until) return;
    // Another request may finish the work first, so it looks again often.
    await time.sleep(Math.min(LOOK_AGAIN_MS, Math.max(250, at - time.now())));
  }
}

/** Runs after a reply has been sent. Everything is saved in the database, so work cut short here is picked up later. */
export async function background(db: Db, tools: Tools, send: Sender | null, began = Date.now(), time: Time = real) {
  const clock = () => new Date(time.now());
  const mail = async () => { if (send) await drain(async () => await deliver(db, send, clock, () => time.now() >= began + MAIL_MS) > 0, () => nextMail(db), began + MAIL_MS, time); };
  const results = await Promise.allSettled([drain(() => step(db, tools, clock), () => nextWork(db), began + CREW_MS, time), mail()]);
  for (const r of results) if (r.status === 'rejected') console.error('Background work stopped:', r.reason instanceof Error ? r.reason.message : 'unknown');
}

/** True if work should have started already, for example because the request doing it was cut off. */
export async function stalled(db: Db, withMail: boolean, now = Date.now()) {
  const due = [await nextWork(db), withMail ? await nextMail(db) : null];
  return due.some(at => at && at.getTime() < now - STALLED_MS);
}
