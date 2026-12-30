import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { settingsFromEnv } from '../src/ai.ts';
import { onlyTerms } from '../src/crew/estimator.ts';
import { step, type Enquiry } from '../src/crew/run.ts';
import { localPostgres, type Db } from '../src/db.ts';
import { deliver, enqueue, n8nSender } from '../src/outbox.ts';
import { answer, approve, customerView, decide, decideFollowUp, draftFollowUps, officeView, reject, submit, summary } from '../src/service.ts';
import { config, fakeAi, goodCrew, TestClock, threeKeys, work } from './helpers.ts';

const db: Db = await localPostgres();
let clock: TestClock, visitor = 0;
beforeEach(async () => { clock = new TestClock(); await db.query('TRUNCATE enquiries,events,outbox,limits CASCADE'); });
const form = { name: 'Asha', email: 'owner@example.com', message: 'I need a 5 page website for my bakery.', website: '' };
const send = (extra = {}) => submit(db, { ...form, ...extra }, 'visitor' + visitor++, config, clock.now());
const row = async (id: string) => (await db.query<Enquiry>('SELECT * FROM enquiries WHERE id=$1', [id]))[0]!;
const picks = [{ id: 'site_base', quantity: 1 }, { id: 'site_page', quantity: 2 }];

test('a normal enquiry becomes a checked quote in three AI requests', async () => {
  const { tools, calls } = fakeAi(db, clock), { id } = await send();
  await work(db, tools, clock);
  const r = await row(id);
  assert.equal(r.status, 'ready'); assert.equal(r.state.quote?.total, 19000); assert.deepEqual(r.state.flags, []);
  assert.deepEqual(calls.map(c => [c.worker, c.provider]), [['reception', 'gemini'], ['estimator', 'gemini'], ['critic', 'groq']]);
});
test('the researcher keeps only facts whose quote is on the page', async () => {
  const { tools } = fakeAi(db, clock), { id } = await send({ website: 'bakery.example' });
  await work(db, tools, clock);
  assert.deepEqual((await row(id)).state.site?.facts.map(f => f.fact), ['It is a bakery.']);
});
test('the critic sends a wrong quote back and the estimator fixes it', async () => {
  const { tools, calls } = fakeAi(db, clock, (c, n) => c.worker === 'estimator' && n === 1 ? { items: [{ id: 'site_base', quantity: 1 }], notCovered: [] } : goodCrew(c, n)), { id } = await send();
  await work(db, tools, clock);
  const r = await row(id);
  assert.equal(r.state.quote?.total, 19000); assert.equal(r.state.rounds, 1); assert.deepEqual(r.state.firstPicks, [{ id: 'site_base', quantity: 1 }]);
  assert.equal(calls.filter(c => c.worker === 'critic').length, 1, 'code proved the mistake, so no AI check was spent on it');
  assert.match(String(calls.filter(c => c.worker === 'estimator')[1]!.input.problemsToFix), /asked for 5 pages/);
});
test('a critic that is never satisfied stops after two rounds and uses at most 9 requests', async () => {
  const { tools, calls } = fakeAi(db, clock, (c, n) => c.worker === 'critic' ? { problems: ['Something is missing.'] } : goodCrew(c, n)), { id } = await send({ website: 'bakery.example' });
  await work(db, tools, clock);
  const r = await row(id);
  assert.equal(r.status, 'ready'); assert.equal(r.state.rounds, 2); assert.match(r.state.flags.join(), /Not settled/); assert.ok(calls.length <= 8, String(calls.length));
});
test('a deadline or discount is not reported as missing from the price list', () => {
  for (const text of ['deadline of one month', '5 day deadline', '3 day deadline.', 'Delivery within 2 weeks', 'ready in 5 days', '10% discount', '50% discount request.', 'ASAP']) assert.ok(onlyTerms(text), text);
  for (const text of ['mobile app', 'food delivery app', 'delivery', '12 months of website care', 'free brand kit', 'discount code feature', 'countdown to the deadline', 'video in 5 days']) assert.ok(!onlyTerms(text), text);
});
test('an empty quote is checked by the critic before it reaches the owner', async () => {
  const empty = { items: [], notCovered: ['mobile app'] };
  const fixed = fakeAi(db, clock, (c, n) => c.worker === 'estimator' && n === 1 ? empty : c.worker === 'critic' && n === 1 ? { problems: ['They asked for a logo.'] } : goodCrew(c, n)), first = await send();
  await work(db, fixed.tools, clock);
  assert.equal((await row(first.id)).state.quote?.total, 19000);
  const agreed = fakeAi(db, clock, (c, n) => c.worker === 'estimator' ? empty : goodCrew(c, n)), second = await send({ message: 'I only need a mobile app.' });
  await work(db, agreed.tools, clock);
  const r = await row(second.id);
  assert.equal(r.status, 'ready'); assert.equal(r.state.quote, undefined); assert.match(r.state.flags.join(), /Nothing on the price list.*mobile app/);
});
test('a missing detail is asked for, and the answer reaches the crew', async () => {
  const { tools, calls } = fakeAi(db, clock, (c, n) => c.worker === 'reception' && n === 1 ? { ...goodCrew(c, n) as object, pages: null, question: 'How many pages do you need?' } : goodCrew(c, n)), { id } = await send();
  await work(db, tools, clock);
  assert.equal((await row(id)).status, 'needs_customer');
  await answer(db, id, 'Five', clock.now());
  await assert.rejects(answer(db, id, 'Six', clock.now()), /already been answered/);
  await work(db, tools, clock);
  assert.equal((await row(id)).status, 'ready');
  assert.deepEqual(calls.filter(c => c.worker === 'reception')[1]!.input.answers, [{ question: 'How many pages do you need?', answer: 'Five' }]);
});
test('a discount request changes nothing until the owner decides', async () => {
  const { tools } = fakeAi(db, clock, (c, n) => c.worker === 'reception' ? { ...goodCrew(c, n) as object, discountPercent: 90 } : goodCrew(c, n)), { id } = await send();
  await work(db, tools, clock);
  const r = await row(id);
  assert.equal(r.state.quote?.total, 19000); assert.match(r.state.flags.join(), /90% off/);
});

for (const stage of ['reception', 'researcher', 'estimator', 'critic']) test(`a crash while saving the ${stage}'s work is recovered`, async () => {
  const { tools } = fakeAi(db, clock), { id } = await send({ website: 'bakery.example' });
  let crashed = false;
  const broken: Db = { query: db.query, tx: async work => { if ((await row(id)).stage === stage && (await row(id)).lease && !crashed && inSave) { crashed = true; throw new Error('power cut'); } return db.tx(work); } };
  let inSave = false;
  for (let i = 0; i < 10 && !crashed; i++) {
    // Only the runner's own save uses this database handle. The AI budget uses the healthy one.
    inSave = true;
    await step(broken, tools, clock.now).catch(e => assert.equal(e.message, 'power cut'));
    if (!crashed) clock.add(1);
  }
  assert.ok(crashed);
  assert.equal(await step(db, tools, clock.now), false, 'the task stays locked until the lease ends');
  await work(db, tools, clock);
  const r = await row(id), log = await db.query<{ worker: string }>('SELECT worker FROM events WHERE enquiry=$1', [id]);
  assert.equal(r.status, 'ready'); assert.equal(r.state.quote?.total, 19000);
  assert.deepEqual(log.map(e => e.worker), ['reception', 'researcher', 'estimator', 'critic'], 'no step was recorded twice');
});

test('if Gemini is down, Groq does the work', async () => {
  const { tools, calls } = fakeAi(db, clock, (c, n) => c.provider === 'gemini' ? 503 : goodCrew(c, n)), { id } = await send();
  await work(db, tools, clock);
  assert.equal((await row(id)).status, 'ready'); assert.ok(calls.some(c => c.provider === 'groq' && c.worker === 'reception'));
});
test('with Cloudflare connected, it checks quotes and steps in for Gemini before Groq does', async () => {
  const { tools, calls } = fakeAi(db, clock, (c, n) => c.provider === 'gemini' && c.worker === 'estimator' ? 503 : goodCrew(c, n), threeKeys); await send();
  await work(db, tools, clock);
  assert.deepEqual(calls.map(c => [c.worker, c.provider]), [['reception', 'gemini'], ['estimator', 'gemini'], ['estimator', 'cloudflare'], ['critic', 'cloudflare']]);
  const [used] = await db.query<{ count: string }>(`SELECT count FROM limits WHERE key LIKE 'cloudflare:tokens:%'`);
  assert.ok(Number(used!.count) >= 120 && Number(used!.count) <= 122, 'the real cost is counted, not the booking');
});
test('if both are down, the task waits and then finishes', async () => {
  let down = true;
  const { tools } = fakeAi(db, clock, (c, n) => down ? 503 : goodCrew(c, n)), { id } = await send();
  await step(db, tools, clock.now);
  const r = await row(id);
  assert.equal(r.status, 'waiting'); assert.equal(r.state.failures, 0, 'an outage is not counted against the task');
  down = false; await work(db, tools, clock);
  assert.equal((await row(id)).status, 'ready');
});
test('answers that fail the checks go to the owner instead of repeating for ever', async () => {
  const { tools, calls } = fakeAi(db, clock, () => 'not json'), { id } = await send();
  await work(db, tools, clock);
  assert.match((await row(id)).state.flags.join(), /could not finish/); assert.ok(calls.length <= 12, String(calls.length));
});
test('with no keys at all, work waits and nothing is lost', async () => {
  const { tools, calls } = fakeAi(db, clock, goodCrew, settingsFromEnv({})), { id } = await send();
  await step(db, tools, clock.now);
  assert.equal((await row(id)).status, 'waiting'); assert.equal(calls.length, 0);
});

test('nothing is queued for sending until the owner approves, and a double click sends once', async () => {
  const { tools } = fakeAi(db, clock), { id } = await send();
  await work(db, tools, clock);
  assert.equal((await db.query('SELECT 1 FROM outbox')).length, 0);
  const both = await Promise.allSettled([1, 2].map(() => approve(db, id, { picks, discountPercent: 10 }, config, clock.now())));
  assert.equal(both.filter(b => b.status === 'fulfilled').length, 1);
  const sent: string[] = [];
  await deliver(db, async (mid, m) => { sent.push(mid + JSON.stringify(m)); return { outcome: 'sent', note: '' }; }, clock.now);
  await deliver(db, async mid => { sent.push(mid); return { outcome: 'sent', note: '' }; }, clock.now);
  assert.equal(sent.length, 1); assert.match(sent[0]!, /17,100/);
});
test('an address that is not on the allowed list is held, never emailed', async () => {
  const { tools } = fakeAi(db, clock), { id } = await send({ email: 'stranger@example.org' });
  await work(db, tools, clock); await approve(db, id, { picks, discountPercent: 0 }, config, clock.now());
  await deliver(db, async () => { throw new Error('must not send'); }, clock.now);
  assert.equal((await db.query('SELECT status FROM outbox'))[0]!.status, 'held');
});
test('a crash after sending leaves the message unsure and never sends it again', async () => {
  await enqueue(db.query, clock.now(), 'x', { kind: 'telegram', text: 'hi' }, null);
  let sends = 0;
  const crash: Db = { query: db.query, tx: async () => { throw new Error('power cut'); } };
  const sender = async () => { sends++; return { outcome: 'sent' as const, note: '' }; };
  await assert.rejects(deliver(crash, sender, clock.now), /power cut/);
  clock.add(6 * 60_000); await deliver(db, sender, clock.now);
  assert.equal(sends, 1); assert.equal((await db.query('SELECT status FROM outbox'))[0]!.status, 'unsure');
});
test('n8n answers are read carefully', async () => {
  const m = { kind: 'telegram' as const, text: 'hi' };
  const n8n = (health: number, hook: () => Response) => n8nSender('https://n8n.example', 's', (async (u: URL) => String(u).endsWith('/healthz') ? new Response('ok') : String(u).endsWith('/healthz/readiness') ? new Response('', { status: health }) : hook()) as typeof fetch, 1);
  const outcome = async (h: number, r: () => Response) => (await n8n(h, r)('id1', m)).outcome;
  assert.equal(await outcome(502, () => { throw new Error('must not be called'); }), 'retry');
  assert.equal(await outcome(200, () => Response.json({ sent: true, id: 'id1' })), 'sent');
  assert.equal(await outcome(200, () => Response.json({ sent: true, id: 'other' })), 'unsure');
  assert.equal(await outcome(200, () => new Response('', { status: 500 })), 'unsure');
  assert.equal(await outcome(200, () => { throw new Error('timeout'); }), 'unsure');
  assert.equal(await outcome(200, () => new Response('', { status: 404 })), 'retry');
  assert.equal(await outcome(200, () => Response.json({ message: 'Database is not ready!' }, { status: 503 })), 'retry');
  assert.equal(await outcome(200, () => new Response('Service Unavailable', { status: 503 })), 'unsure');
  assert.equal((await n8nSender(undefined, undefined)('id1', m)).outcome, 'retry');
});

test('a quiet customer gets one drafted follow-up, sent only after approval', async () => {
  const { tools } = fakeAi(db, clock), { id } = await send();
  await work(db, tools, clock); await approve(db, id, { picks, discountPercent: 0 }, config, clock.now());
  assert.equal(await draftFollowUps(db, tools, clock.now), 0);
  clock.add(3 * 86_400_000);
  assert.equal(await draftFollowUps(db, tools, clock.now), 1); assert.equal(await draftFollowUps(db, tools, clock.now), 0);
  assert.equal((await db.query(`SELECT 1 FROM outbox WHERE dedupe LIKE 'nudge:%'`)).length, 0);
  await decideFollowUp(db, id, true, config, clock.now());
  assert.equal((await db.query(`SELECT 1 FROM outbox WHERE dedupe LIKE 'nudge:%'`)).length, 1);
  await decide(db, id, 'accepted', clock.now());
  assert.equal((await db.query(`SELECT status FROM outbox WHERE dedupe LIKE 'nudge:%'`))[0]!.status, 'held');
});
test('the customer page hides the owner\'s notes and the email address', async () => {
  const { tools } = fakeAi(db, clock, (c, n) => c.worker === 'reception' ? { ...goodCrew(c, n) as object, discountPercent: 30 } : goodCrew(c, n)), { id } = await send();
  await work(db, tools, clock);
  const seen = JSON.stringify(await customerView(db, id));
  assert.ok(!seen.includes('owner@example.com') && !seen.includes('30% off') && !seen.includes('"flags"'));
  assert.equal(await customerView(db, '00000000-0000-4000-8000-000000000000'), null);
  assert.match(JSON.stringify(await officeView(db)), /30% off/);
});
test('limits: 3 an hour per visitor, bad forms refused, repeats reuse the quote', async () => {
  const { tools, calls } = fakeAi(db, clock);
  for (let i = 0; i < 3; i++) await submit(db, { ...form, message: form.message + i }, 'same', config, clock.now());
  await assert.rejects(submit(db, form, 'same', config, clock.now()), /3 enquiries an hour/);
  for (const bad of [{}, { ...form, name: ' ' }, { ...form, email: 'x' }, { ...form, message: 'hi' }, { ...form, message: 'a'.repeat(1501) }, null]) await assert.rejects(submit(db, bad, 'v' + visitor++, config, clock.now()));
  await work(db, tools, clock); const before = calls.length;
  const again = await send({ name: 'Ravi', message: form.message + '0' });
  assert.equal((await row(again.id)).status, 'ready'); assert.equal((await row(again.id)).name, 'Ravi');
  await work(db, tools, clock); assert.equal(calls.length, before);
});
test('one summary a day, with counts and no customer details', async () => {
  assert.equal(await summary(db, config, clock.now()), null);
  const { tools } = fakeAi(db, clock); const { id } = await send(); await work(db, tools, clock);
  const text = await summary(db, config, clock.now());
  assert.match(text!, /1 ready to approve/); assert.ok(!text!.includes('Asha')); assert.equal(await summary(db, config, clock.now()), null);
  await reject(db, id, clock.now()); await assert.rejects(approve(db, id, { picks, discountPercent: 0 }, config, clock.now()), /already been decided/);
});
