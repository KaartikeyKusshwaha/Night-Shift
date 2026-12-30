import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { background, stalled, type Time } from '../src/background.ts';
import { localPostgres, type Db } from '../src/db.ts';
import { enqueue, type Sender } from '../src/outbox.ts';
import { submit } from '../src/service.ts';
import { config, fakeAi, goodCrew, TestClock } from './helpers.ts';

const db: Db = await localPostgres();
let clock: TestClock, time: Time;
beforeEach(async () => {
  clock = new TestClock(); time = { now: () => clock.at, sleep: async ms => { clock.add(ms); } };
  await db.query('TRUNCATE enquiries,events,outbox,limits CASCADE');
});
const send = () => submit(db, { name: 'Asha', email: 'owner@example.com', message: 'I need a 5 page website for my bakery.', website: '' }, 'v', config, clock.now());
const status = async (id: string) => (await db.query<{ status: string }>('SELECT status FROM enquiries WHERE id=$1', [id]))[0]!.status;
const mail = () => enqueue(db.query, clock.now(), 'm1', { kind: 'email', to: 'owner@example.com', subject: 's', text: 't' }, null);
const outbox = async () => (await db.query<{ status: string }>('SELECT status FROM outbox'))[0]!.status;

test('one request finishes the whole quote', async () => {
  const { tools } = fakeAi(db, clock), { id } = await send();
  await background(db, tools, null, clock.at, time);
  assert.equal(await status(id), 'ready');
});
test('a short wait for a free AI request is waited out in the same request', async () => {
  const { tools } = fakeAi(db, clock, (c, n) => c.worker === 'reception' && n <= 2 ? 429 : goodCrew(c, n)), { id } = await send(), began = clock.at;
  await background(db, tools, null, began, time);
  assert.equal(await status(id), 'ready'); assert.ok(clock.at > began);
});
test('work cut off by the time limit is noticed and finished by the next visit', async () => {
  const { tools } = fakeAi(db, clock), { id } = await send();
  await db.query("UPDATE enquiries SET lease=$1, lease_until=$2", ['00000000-0000-4000-8000-000000000001', new Date(clock.at + 180_000)]);
  assert.equal(await stalled(db, true, clock.at + 60_000), false, 'another request may still be working on it');
  clock.add(190_000);
  assert.equal(await stalled(db, true, clock.at), true);
  await background(db, tools, null, clock.at, time);
  assert.equal(await status(id), 'ready'); assert.equal(await stalled(db, true, clock.at + 60_000), false);
});
test('no step or message starts near the time limit', async () => {
  const { tools, calls } = fakeAi(db, clock); await send(); await mail();
  let sent = 0;
  await background(db, tools, async () => { sent++; return { outcome: 'sent', note: '' }; }, clock.at - 200_000, time);
  assert.equal(calls.length, 0); assert.equal(sent, 0); assert.equal(await outbox(), 'pending');
});
test('n8n can take three and a half minutes to wake and the message still goes out once', async () => {
  const { tools } = fakeAi(db, clock), began = clock.at, awake = began + 205_000;
  let sent = 0;
  // Like the real sender: it gives n8n 90 seconds, then asks to be tried again.
  const sender: Sender = async () => {
    const until = clock.at + 90_000; clock.at = Math.min(until, Math.max(clock.at, awake));
    if (clock.at < awake) return { outcome: 'retry', note: 'asleep' };
    sent++; return { outcome: 'sent', note: '' };
  };
  await mail(); await background(db, tools, sender, began, time);
  assert.equal(sent, 1); assert.equal(await outbox(), 'sent'); assert.ok(clock.at - began < 255_000, 'leaves 45 seconds for the send itself');
});
test('two requests at once never do the same work twice', async () => {
  const { tools, calls } = fakeAi(db, clock), { id } = await send(); await mail();
  let sent = 0;
  const sender: Sender = async () => { sent++; return { outcome: 'sent', note: '' }; };
  await Promise.all([background(db, tools, sender, clock.at, time), background(db, tools, sender, clock.at, time)]);
  assert.equal(await status(id), 'ready'); assert.equal(calls.length, 3); assert.equal(sent, 1);
});
