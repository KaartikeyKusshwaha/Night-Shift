import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { score, type Case } from '../evals/score.ts';
import { newSession, sameSecret, validSession } from '../src/auth.ts';
import { buildQuote, codeChecks } from '../src/quote.ts';

const cases = JSON.parse(readFileSync('evals/cases.json', 'utf8')) as Case[];
test('every expected answer in the test set is itself a valid quote', () => {
  assert.equal(cases.length, 30);
  for (const c of cases) {
    const picks = Object.entries(c.items).map(([id, quantity]) => ({ id, quantity }));
    if (c.ownerOnly) { assert.equal(picks.length, 0); continue; }
    buildQuote(picks, { deadlineDays: null }); assert.deepEqual(codeChecks(picks, c.facts), [], c.id);
  }
});
test('the score counts a quote only if every item and quantity match', () => {
  const c = cases[0]!, right = Object.entries(c.items).map(([id, quantity]) => ({ id, quantity }));
  const text = score(cases, { models: { a: 'm' }, planted: [{ id: c.id, mistake: 'x', caught: false, said: [] }], cases: [{ id: c.id, asked: false, facts: c.facts, first: right.slice(1), final: right, total: 1, rounds: 1, flags: [] }] });
  assert.match(text, /WITHOUT the Critic: 0 of 1/); assert.match(text, /WITH the Critic: 1 of 1/); assert.match(text, /caught: 0 of 1/);
});
test('n8n files hold no keys and match the names the app uses', () => {
  const files = readdirSync('n8n').filter(f => f.endsWith('.json')).map(f => readFileSync('n8n/' + f, 'utf8'));
  assert.equal(files.length, 3);
  for (const f of files) for (const n of JSON.parse(f).nodes) for (const c of Object.values(n.credentials ?? {}) as { id: string }[]) assert.equal(c.id, '');
  assert.ok(files.some(f => f.includes('"night-shift-email"')) && files.some(f => f.includes('"night-shift-telegram"')));
});
test('sessions expire, can\'t be changed, and need a real password', () => {
  const env = { OFFICE_PASSWORD: 'a-long-password', SESSION_SECRET: 's'.repeat(32) } as unknown as NodeJS.ProcessEnv, { value } = newSession(0, env);
  assert.equal(validSession(value, 1, env), true); assert.equal(validSession(value, 13 * 3_600_000, env), false);
  assert.equal(validSession('9' + value, 1, env), false); assert.equal(validSession(value, 1, { ...env, OFFICE_PASSWORD: 'changed-password' }), false);
  assert.equal(validSession(value, 1, {} as NodeJS.ProcessEnv), false); assert.equal(sameSecret('', ''), false); assert.equal(sameSecret(undefined, undefined), false);
});
