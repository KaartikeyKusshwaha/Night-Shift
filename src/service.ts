import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AiWait } from './ai.ts';
import { followup } from './crew/followup.ts';
import { jobOf, log, type Clock, type Enquiry } from './crew/run.ts';
import { newState, type State, type Tools } from './crew/types.ts';
import { reserve, type Db } from './db.ts';
import { enqueue } from './outbox.ts';
import { business } from './pricelist.ts';
import { buildQuote, rupees, type Pick, type Quote } from './quote.ts';

export class Refused extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status; } }
export const PER_VISITOR = 3, DAYS_AHEAD = 7, QUIET_DAYS = 3;
const DAY = 86_400_000;
export const isId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

const optional = (rule: z.ZodString | z.ZodEmail) => z.preprocess(v => typeof v === 'string' && !v.trim() ? null : v, rule.nullable().optional()).transform(v => v ?? null);
export const enquirySchema = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(80, 'Use a name of up to 80 characters.'),
  email: optional(z.email('Check the email address.').max(200)),
  website: optional(z.string().trim().max(300, 'That web address is too long.')),
  message: z.string().trim().min(10, 'Tell us a little more about what you need.').max(1500, 'Keep the enquiry under 1,500 characters.'),
});

export type Config = { perDay: number; allowedEmails: string[]; origin: string };

export async function submit(db: Db, input: unknown, visitor: string, config: Config, now: Date, source = 'form') {
  const parsed = enquirySchema.safeParse(input);
  if (!parsed.success) throw new Refused(parsed.error.issues[0]?.message ?? 'Check the form.');
  const e = parsed.data, id = randomUUID();
  const who = createHash('sha256').update(visitor).digest('hex').slice(0, 32);
  if (!await reserve(db.query, `visitor:${Math.floor(now.getTime() / 3_600_000)}:${who}`, 1, PER_VISITOR)) throw new Refused(`You can send ${PER_VISITOR} enquiries an hour. Please try again later.`, 429);
  const today = now.toISOString().slice(0, 10);
  const hash = createHash('sha256').update([today, e.message.toLowerCase().replace(/\s+/g, ' '), e.website ?? ''].join('\n')).digest('hex');
  const insert = (status: string, stage: string, state: State, wait: Date | null) => db.query('INSERT INTO enquiries(id,created_at,updated_at,source,name,email,message,website,hash,status,stage,state,wait_until) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)', [id, now, source, e.name, e.email, e.message, e.website, hash, status, stage, JSON.stringify(state), wait]);

  // The same words on the same day get the same crew work, so no AI requests are spent twice.
  const same = (await db.query<{ state: State }>(`SELECT state FROM enquiries WHERE hash=$1 AND status='ready' AND state->'answers'='[]'::jsonb AND state->'quote' IS NOT NULL ORDER BY created_at LIMIT 1`, [hash]))[0];
  if (same) {
    await insert('ready', 'done', same.state, null);
    await log(db.query, id, now, 'reception', 'done', 'The same enquiry was already worked out today, so the crew reused that quote.');
    return { id, startsAt: null };
  }
  const start = Date.parse(today);
  for (let ahead = 0; ahead < DAYS_AHEAD; ahead++) {
    const day = new Date(start + ahead * DAY);
    if (!await reserve(db.query, 'enquiries:' + day.toISOString().slice(0, 10), 1, config.perDay)) continue;
    await insert(ahead ? 'waiting' : 'queued', 'reception', newState(), ahead ? day : null);
    if (ahead) await log(db.query, id, now, 'reception', 'skip', `Today's free limit is used up. The crew starts on ${day.toISOString().slice(0, 10)}.`);
    return { id, startsAt: ahead ? day : null };
  }
  throw new Refused('The crew is fully booked for a week. Please try again later.', 503);
}

export async function answer(db: Db, id: string, text: unknown, now: Date) {
  const reply = z.string().trim().min(1).max(500).safeParse(text);
  if (!reply.success) throw new Refused('Write an answer of up to 500 characters.');
  await db.tx(async query => {
    const row = (await query<Enquiry>(`SELECT * FROM enquiries WHERE id=$1 FOR UPDATE`, [id]))[0];
    if (!row || row.status !== 'needs_customer' || !row.state.question) throw new Refused('This question has already been answered.', 409);
    const state: State = { ...row.state, question: undefined, answers: [...row.state.answers, { question: row.state.question, answer: reply.data }] };
    await query(`UPDATE enquiries SET status='queued',state=$1::jsonb,updated_at=$2 WHERE id=$3`, [JSON.stringify(state), now, id]);
    await log(query, id, now, 'customer', 'done', reply.data);
  });
}

export const quoteEmail = (row: { id: string; name: string }, quote: Quote, note: string | undefined, origin: string) => ({
  kind: 'email' as const, subject: `Your quote from ${business.name}`,
  text: [`Hello ${row.name},`, '', `Thank you for your enquiry. Here is your quote.`, '', ...quote.lines.map(l => `${l.name} × ${l.quantity}: ${rupees(l.amount)}`),
    ...(quote.bundle ? [`Bundle saving: −${rupees(quote.bundle)}`] : []), ...(quote.rush ? [`Rush work: ${rupees(quote.rush)}`] : []), ...(quote.discount ? [`Discount: −${rupees(quote.discount)}`] : []),
    '', `Total: ${rupees(quote.total)}`, ...(note ? ['', note] : []), '', `See it or reply here: ${origin}/e/${row.id}`, '', business.name, business.note].join('\n'),
});

const approval = z.object({ picks: z.array(z.object({ id: z.string(), quantity: z.int() })).max(15), discountPercent: z.int(), note: z.string().trim().max(600).optional() });

export async function approve(db: Db, id: string, input: unknown, config: Config, now: Date) {
  const parsed = approval.safeParse(input);
  if (!parsed.success) throw new Refused('Check the quantities, discount and note.');
  const { picks, discountPercent, note } = parsed.data;
  await db.tx(async query => {
    const row = (await query<Enquiry>('SELECT * FROM enquiries WHERE id=$1 FOR UPDATE', [id]))[0];
    if (!row || row.status !== 'ready') throw new Refused('This quote has already been decided.', 409);
    let quote: Quote;
    try { quote = buildQuote(picks as Pick[], { deadlineDays: row.state.brief?.deadlineDays ?? null, discountPercent }); } catch (e) { throw new Refused(e instanceof Error ? e.message : 'The quote could not be worked out.'); }
    const allowed = !!row.email && config.allowedEmails.includes(row.email.toLowerCase());
    const state: State = { ...row.state, picks, quote, ownerNote: note || undefined };
    await query(`UPDATE enquiries SET status='approved',state=$1::jsonb,updated_at=$2,sent_at=$2 WHERE id=$3`, [JSON.stringify(state), now, id]);
    await log(query, id, now, 'owner', 'done', `Approved the quote. Total: ${rupees(quote.total)}.`);
    if (row.email) await enqueue(query, now, 'quote:' + id, { ...quoteEmail(row, quote, note || undefined, config.origin), to: row.email }, id, !allowed);
  });
}

export async function reject(db: Db, id: string, now: Date) {
  await db.tx(async query => {
    if (!(await query(`UPDATE enquiries SET status='rejected',updated_at=$1 WHERE id=$2 AND status='ready' RETURNING id`, [now, id])).length) throw new Refused('This quote has already been decided.', 409);
    await log(query, id, now, 'owner', 'done', 'Closed the enquiry without a quote.');
  });
}

/** The customer says yes or no to an approved quote. Either answer cancels the follow-up. */
export async function decide(db: Db, id: string, choice: unknown, now: Date) {
  if (choice !== 'accepted' && choice !== 'declined') throw new Refused('Choose yes or no.');
  await db.tx(async query => {
    if (!(await query(`UPDATE enquiries SET status=$1,updated_at=$2 WHERE id=$3 AND status='approved' RETURNING id`, [choice, now, id])).length) throw new Refused('This quote is not waiting for an answer.', 409);
    await query(`UPDATE outbox SET status='held',error='The customer already answered.',updated_at=$1 WHERE dedupe=$2 AND status='pending'`, [now, 'nudge:' + id]);
    await log(query, id, now, 'customer', 'done', choice === 'accepted' ? 'Accepted the quote.' : 'Said no to the quote.');
  });
}

/** Drafts one nudge for each customer who has been quiet for three days. The owner still has to approve it. */
export async function draftFollowUps(db: Db, tools: Tools, clock: Clock) {
  const due = await db.query<Enquiry>(`SELECT * FROM enquiries WHERE status='approved' AND follow_up='none' AND sent_at<=$1 ORDER BY sent_at LIMIT 5`, [new Date(clock().getTime() - QUIET_DAYS * DAY)]);
  let drafted = 0;
  for (const row of due) {
    try {
      const text = await followup(jobOf(row), tools);
      await db.tx(async query => {
        const saved = await query(`UPDATE enquiries SET follow_up='draft',state=jsonb_set(state,'{followUp}',$1::jsonb),updated_at=$2 WHERE id=$3 AND follow_up='none' AND status='approved' RETURNING id`, [JSON.stringify(text), clock(), row.id]);
        if (saved.length) { drafted++; await log(query, row.id, clock(), 'followup', 'done', 'Drafted a follow-up for the owner to approve.'); }
      });
    } catch (e) { if (!(e instanceof AiWait)) throw e; break; }
  }
  return drafted;
}

export async function decideFollowUp(db: Db, id: string, send: boolean, config: Config, now: Date) {
  await db.tx(async query => {
    const row = (await query<Enquiry>(`UPDATE enquiries SET follow_up=$1,updated_at=$2 WHERE id=$3 AND follow_up='draft' AND status='approved' RETURNING *`, [send ? 'approved' : 'skipped', now, id]))[0];
    if (!row) throw new Refused('This follow-up has already been decided.', 409);
    if (send && row.email) await enqueue(query, now, 'nudge:' + id, { kind: 'email', to: row.email, subject: `About your quote from ${business.name}`, text: `Hello ${row.name},\n\n${row.state.followUp}\n\nYour quote: ${config.origin}/e/${id}\n\n${business.name}\n${business.note}` }, id, !config.allowedEmails.includes(row.email.toLowerCase()));
    await log(query, id, now, 'owner', 'done', send ? 'Approved the follow-up.' : 'Skipped the follow-up.');
  });
}

/** One message a day. It holds counts only, never customer details. */
export async function summary(db: Db, config: Config, now: Date): Promise<string | null> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(now);
  const rows = await db.query<{ status: string; flagged: boolean; follow_up: string }>(`SELECT status, jsonb_array_length(state->'flags')>0 AS flagged, follow_up FROM enquiries WHERE created_at>$1 OR status='ready' OR follow_up='draft'`, [new Date(now.getTime() - DAY)]);
  if (!rows.length) return null;
  const count = (test: (r: typeof rows[number]) => boolean) => rows.filter(test).length;
  const parts = [[count(r => r.status === 'ready' && !r.flagged), 'ready to approve'], [count(r => r.status === 'ready' && r.flagged), 'need a closer look'], [count(r => r.status === 'needs_customer'), 'waiting for the customer'], [count(r => r.status === 'queued' || r.status === 'waiting'), 'still with the crew'], [count(r => r.follow_up === 'draft'), 'follow-ups to check']] as const;
  const text = `Night Shift, ${day}\n` + (parts.filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join('\n') || 'Nothing needs you.') + `\n${config.origin}/office`;
  return await enqueue(db.query, now, 'summary:' + day, { kind: 'telegram', text }, null) ? text : null;
}

/** The owner settles a message whose delivery is unknown. */
export async function settleMessage(db: Db, id: string, action: unknown, now: Date) {
  if (action !== 'resend' && action !== 'delivered') throw new Refused('Choose what happened to the message.');
  const rows = await db.query(`UPDATE outbox SET status=$1,attempts=0,next_at=$2,updated_at=$2,error=NULL WHERE id=$3 AND status IN ('unsure','failed') RETURNING id`, [action === 'resend' ? 'pending' : 'sent', now, id]);
  if (!rows.length) throw new Refused('This message is already settled.', 409);
}

export type Event = { id: number; at: string; worker: string; kind: string; text: string };
const events = async (db: Db, id: string): Promise<Event[]> => (await db.query<{ id: string; at: Date; worker: string; kind: string; text: string }>('SELECT id,at,worker,kind,text FROM events WHERE enquiry=$1 ORDER BY id', [id])).map(e => ({ ...e, id: Number(e.id), at: new Date(e.at).toISOString() }));
const wait = (row: Enquiry) => row.status === 'waiting' && row.wait_until ? new Date(row.wait_until).toISOString() : null;

/** What the person holding the private link may see. The owner's flags and email address stay out. */
export async function customerView(db: Db, id: string) {
  const row = (await db.query<Enquiry>('SELECT * FROM enquiries WHERE id=$1', [id]))[0];
  if (!row) return null;
  return { id, name: row.name, message: row.message, website: row.website, createdAt: new Date(row.created_at).toISOString(), status: row.status, stage: row.stage, waitUntil: wait(row), question: row.state.question ?? null, siteFacts: row.state.site?.facts ?? [], quote: row.state.quote ?? null, notCovered: row.state.notCovered, note: row.status === 'ready' ? null : row.state.ownerNote ?? null, events: await events(db, id) };
}
export type CustomerView = NonNullable<Awaited<ReturnType<typeof customerView>>>;

export async function officeView(db: Db) {
  const rows = await db.query<Enquiry>('SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 100');
  const mail = await db.query<{ id: string; enquiry: string | null; kind: string; status: string; error: string | null; dedupe: string; updated_at: Date }>('SELECT id,enquiry,kind,status,error,dedupe,updated_at FROM outbox ORDER BY created_at DESC LIMIT 100');
  return {
    enquiries: rows.map(r => ({ id: r.id, name: r.name, email: r.email, message: r.message, website: r.website, createdAt: new Date(r.created_at).toISOString(), status: r.status, stage: r.stage, waitUntil: wait(r), working: !!r.lease, brief: r.state.brief ?? null, picks: r.state.picks ?? [], quote: r.state.quote ?? null, flags: r.state.flags, followUp: r.follow_up, followUpText: r.state.followUp ?? null, rounds: r.state.rounds })),
    messages: mail.map(m => ({ ...m, updated_at: new Date(m.updated_at).toISOString() })),
  };
}
export type OfficeView = Awaited<ReturnType<typeof officeView>>;
