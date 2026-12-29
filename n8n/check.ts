import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { n8nSender } from '../src/outbox.ts';

const base = 'http://127.0.0.1:5678', started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);
const limit = Number(process.env.READY_LIMIT || 420);
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const email = { kind: 'email', to: 'nobody@example.com', subject: 'Check', text: 'Line one\n"Quoted" ₹1,000' } as const;

while (!(await fetch(`${base}/healthz/readiness`).then(r => r.ok, () => false))) {
  assert.ok(seconds() < limit, `n8n was not ready within ${limit} s`);
  assert.equal(execFileSync('docker', ['inspect', 'n8n', '--format', '{{.State.Running}}'], { encoding: 'utf8' }).trim(), 'true', `n8n stopped after ${seconds()} s`);
  await pause(1000);
}
console.log(`n8n was ready after ${seconds()} s`);
if (process.env.FIRST_START) process.exit(0);

const send = n8nSender(base, process.env.N8N_SECRET);
let first = await send('first', email);
while (first.outcome === 'retry' && seconds() < limit + 60) { await pause(2000); first = await send('first', email); }
assert.equal(first.outcome, 'sent', first.note);
console.log(`first message confirmed after ${seconds()} s`);

const wrong = await n8nSender(base, 'wrong-secret')('wrong', email);
assert.equal(wrong.outcome, 'retry', 'a wrong secret must be refused');
console.log(`wrong secret: ${wrong.note}`);

const times: number[] = [];
for (let i = 0; i < 20; i++) {
  const at = Date.now(), result = await send(`message-${i}`, email);
  assert.equal(result.outcome, 'sent', result.note);
  times.push(Date.now() - at);
}
console.log(`20 of 20 more messages confirmed, slowest ${Math.max(...times)} ms`);
