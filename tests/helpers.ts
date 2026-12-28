import { createAi, settingsFromEnv, type Provider } from '../src/ai.ts';
import { nextWork, step } from '../src/crew/run.ts';
import type { Tools } from '../src/crew/types.ts';
import type { Db } from '../src/db.ts';

export const config = { perDay: 40, allowedEmails: ['owner@example.com'], origin: 'https://night.example' };
export const settings = settingsFromEnv({ GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' });
export const threeKeys = settingsFromEnv({ GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', CLOUDFLARE_API_TOKEN: 'c', CLOUDFLARE_ACCOUNT_ID: 'a' });
export class TestClock { at: number; constructor(iso = '2026-12-29T10:00:00Z') { this.at = Date.parse(iso); } now = () => new Date(this.at); add(ms: number) { this.at += ms; } }

export type Call = { provider: Provider; worker: string; at: number; input: Record<string, unknown> };
type Script = (call: Call, nth: number) => unknown;
export const goodCrew: Script = ({ worker }) => ({
  reception: { isEnquiry: true, summary: 'Wants a 5-page website.', wants: ['5-page website'], pages: 5, products: null, deadlineDays: null, discountPercent: null, question: null },
  researcher: { facts: [{ fact: 'It is a bakery.', quote: 'fresh bread every morning' }, { fact: 'It has 40 shops.', quote: 'forty shops across India' }] },
  estimator: { items: [{ id: 'site_base', quantity: 1 }, { id: 'site_page', quantity: 2 }], notCovered: [] },
  critic: { problems: [] },
  followup: { message: 'I wanted to check whether you had any questions about the website quote.' },
} as Record<string, unknown>)[worker];

/** Stands in for both AI services. A script returns the answer, a number for an HTTP error, or throws for no reply. */
export function fakeAi(db: Db, clock: TestClock, script: Script = goodCrew, use = settings) {
  const calls: Call[] = [];
  const send = (async (url: string, init: RequestInit) => {
    const provider = String(url).includes('groq') ? 'groq' as const : String(url).includes('cloudflare') ? 'cloudflare' as const : 'gemini' as const, chat = provider !== 'gemini', body = JSON.parse(String(init.body));
    const system: string = chat ? body.messages[0].content : body.systemInstruction.parts[0].text;
    const worker = /receptionist/.test(system) ? 'reception' : /researcher/.test(system) ? 'researcher' : /estimator/.test(system) ? 'estimator' : /check quotes/.test(system) ? 'critic' : 'followup';
    const call = { provider, worker, at: clock.at, input: JSON.parse(chat ? body.messages[1].content : body.contents[0].parts[0].text) };
    calls.push(call);
    const reply = script(call, calls.filter(c => c.worker === worker).length);
    if (typeof reply === 'number') return new Response('{}', { status: reply, headers: reply === 429 ? { 'retry-after': '30' } : {} });
    const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
    return Response.json(chat ? { choices: [{ message: { content: text } }], usage: { neurons: 60 } } : { candidates: [{ content: { parts: [{ text }] } }] });
  }) as typeof fetch;
  const tools: Tools = { ai: createAi(db, use, clock.now, send), readSite: async () => 'Welcome. We bake fresh bread every morning in Lucknow.' };
  return { tools, calls };
}

/** Runs the crew and moves the clock forward whenever everyone is waiting. */
export async function work(db: Db, tools: Tools, clock: TestClock, maxSteps = 5000) {
  for (let i = 0; i < maxSteps; i++) {
    if (await step(db, tools, clock.now)) continue;
    const next = await nextWork(db);
    if (!next) return;
    clock.at = Math.max(clock.at + 1, next.getTime());
  }
  throw new Error('The crew never finished.');
}
