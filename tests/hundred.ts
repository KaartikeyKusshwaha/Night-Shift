import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayKey, providers } from '../src/ai.ts';
import { localPostgres } from '../src/db.ts';
import { submit } from '../src/service.ts';
import { config, fakeAi, goodCrew, settings, threeKeys, TestClock, work, type Call } from './helpers.ts';

// The providers' own limits. Gemini's are third-party reports, Groq's are published.
const real = { gemini: { minute: 15, day: 500 }, groq: { minute: 10, day: 100 }, cloudflare: { minute: 300, day: 160 } };
function check(calls: Call[]) {
  for (const provider of providers) {
    const mine = calls.filter(c => c.provider === provider), days = new Map<string, number>();
    for (const c of mine) { const d = dayKey(provider, new Date(c.at)); days.set(d, (days.get(d) ?? 0) + 1); }
    for (const [d, n] of days) assert.ok(n <= threeKeys.limits[provider].perDay.live && n <= real[provider].day, `${provider} ${d}: ${n}`);
    for (let i = 0; i < mine.length; i++) assert.ok(mine.filter(c => c.at >= mine[i]!.at && c.at < mine[i]!.at + 60_000).length <= real[provider].minute, `${provider} minute`);
  }
}

export const hundred = (name: string, script: typeof goodCrew, use = settings) =>
  test(`100 enquiries at once, ${name}: every one finishes and no limit is passed`, async () => {
    const db = await localPostgres(), clock = new TestClock(), { tools, calls } = fakeAi(db, clock, script, use);
    const starts: (Date | null)[] = [];
    for (let i = 0; i < 100; i++) starts.push((await submit(db, { name: 'C' + i, message: `Website number ${i} with 5 pages`, website: i % 2 ? 'shop.example' : '' }, 'v' + i, config, clock.now())).startsAt);
    assert.equal(starts.filter(s => s === null).length, 40);
    await work(db, tools, clock);
    const rows = await db.query<{ status: string; quoted: boolean }>(`SELECT status, state->'quote' IS NOT NULL AS quoted FROM enquiries`);
    assert.equal(rows.length, 100); assert.ok(rows.every(r => r.status === 'ready' && r.quoted));
    check(calls);
    const count = (p: string) => calls.filter(c => c.provider === p).length;
    console.log(`${name}: ${calls.length} requests (Gemini ${count('gemini')}, Groq ${count('groq')}, Cloudflare ${count('cloudflare')}), done in ${((clock.at - Date.parse('2026-12-29T10:00:00Z')) / 3_600_000).toFixed(1)} simulated hours`);
  });
