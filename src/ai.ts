import { z } from 'zod';
import { counter, reserve, setCounter, type Db } from './db.ts';

export type Provider = 'gemini' | 'cloudflare' | 'groq';
export const providers = ['gemini', 'cloudflare', 'groq'] as const;
/** Who does the work first, and who steps in. The checker starts on a different model from the maker. */
const order = { maker: ['gemini', 'cloudflare', 'groq'], checker: ['cloudflare', 'groq', 'gemini'] } satisfies Record<string, Provider[]>;
export type Lane = 'live' | 'eval';
export type Ask<T> = { system: string; input: string; schema: z.ZodType<T>; role: keyof typeof order; lane?: Lane; maxAnswer?: number };
export type Answer<T> = { value: T; provider: Provider; model: string; ms: number };
export type Ai = { ask: <T>(question: Ask<T>) => Promise<Answer<T>> };

/** Thrown when no free request is available right now. The task is saved and tried again at `until`. */
export class AiWait extends Error {
  until: Date; badAnswer: boolean;
  constructor(until: Date, reason: string, badAnswer = false) { super(reason); this.until = until; this.badAnswer = badAnswer; }
}
class ProviderDown extends Error { pauseMs: number; constructor(message: string, pauseMs: number) { super(message); this.pauseMs = pauseMs; } }

/** `cost` turns tokens into the unit the provider counts by. Cloudflare counts neurons, the others count tokens. */
type Limits = { perMinute: number; perDay: Record<Lane, number>; costPerMinute: number; costPerDay: number; cost: (input: number, output: number) => number };
export type AiSettings = {
  keys: Partial<Record<Provider, string>>; cloudflareAccount?: string; models: Record<Provider, string>; limits: Record<Provider, Limits>;
};
const MAX_ANSWER = 600, THINKING = 500, TIMEOUT_MS = 12_000;
const sum = (input: number, output: number) => input + output;
const number = (value: string | undefined, fallback: number) => { const n = Number(value); return value && Number.isInteger(n) && n >= 0 ? n : fallback; };

export function settingsFromEnv(env: Record<string, string | undefined> = process.env): AiSettings {
  return {
    keys: { gemini: env.GEMINI_API_KEY || undefined, groq: env.GROQ_API_KEY || undefined, cloudflare: env.CLOUDFLARE_ACCOUNT_ID ? env.CLOUDFLARE_API_TOKEN || undefined : undefined },
    cloudflareAccount: env.CLOUDFLARE_ACCOUNT_ID,
    models: { gemini: env.GEMINI_MODEL || 'gemini-3.1-flash-lite', cloudflare: env.CLOUDFLARE_MODEL || '@cf/openai/gpt-oss-120b', groq: env.GROQ_MODEL || 'openai/gpt-oss-120b' },
    // A clock minute can meet the next one, so each per-minute cap is under half the provider's own limit.
    limits: {
      gemini: { perMinute: 7, perDay: { live: number(env.GEMINI_LIVE_PER_DAY, 350), eval: number(env.GEMINI_EVAL_PER_DAY, 50) }, costPerMinute: 100_000, costPerDay: 5_000_000, cost: sum },
      // The free plan gives 10,000 neurons a day. These are the published rates for GPT-OSS 120B.
      cloudflare: { perMinute: 60, perDay: { live: number(env.CLOUDFLARE_LIVE_PER_DAY, 120), eval: number(env.CLOUDFLARE_EVAL_PER_DAY, 40) }, costPerMinute: 9_000, costPerDay: 9_000, cost: (i, o) => Math.ceil(i * 0.031818 + o * 0.068182) },
      groq: { perMinute: 5, perDay: { live: number(env.GROQ_LIVE_PER_DAY, 60), eval: number(env.GROQ_EVAL_PER_DAY, 20) }, costPerMinute: 4_000, costPerDay: 180_000, cost: sum },
    },
  };
}

/** Google's day starts at midnight Pacific time. The others are counted by UTC day. */
export const dayKey = (provider: Provider, at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: provider === 'gemini' ? 'America/Los_Angeles' : 'UTC', dateStyle: 'short' }).format(at);
function nextDay(provider: Provider, at: Date) {
  const today = dayKey(provider, at);
  const quarter = 15 * 60_000;
  let t = Math.ceil((at.getTime() + 1) / quarter) * quarter;
  while (dayKey(provider, new Date(t)) === today) t += quarter;
  return new Date(t + 60_000);
}

// Providers accept only part of JSON Schema, so length and range rules are checked by zod afterwards.
const unsupported = new Set(['$schema', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems', 'pattern', 'format']);
export function plainSchema(schema: z.ZodType): unknown {
  const strip = (node: unknown): unknown => Array.isArray(node) ? node.map(strip)
    : node && typeof node === 'object' ? Object.fromEntries(Object.entries(node).filter(([k]) => !unsupported.has(k)).map(([k, v]) => [k, strip(v)])) : node;
  return strip(z.toJSONSchema(schema));
}

export function createAi(db: Db, settings: AiSettings, now: () => Date = () => new Date(), send: typeof fetch = fetch): Ai {
  async function call(provider: Provider, q: Ask<unknown>): Promise<{ text: string; neurons?: number }> {
    const key = settings.keys[provider]!, schema = plainSchema(q.schema), model = settings.models[provider];
    let response: Response;
    try {
      response = provider === 'gemini'
        ? await send(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal: AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({ systemInstruction: { parts: [{ text: q.system }] }, contents: [{ role: 'user', parts: [{ text: q.input }] }], generationConfig: { temperature: 0, candidateCount: 1, thinkingConfig: { thinkingLevel: 'MINIMAL' }, maxOutputTokens: q.maxAnswer ?? MAX_ANSWER, responseMimeType: 'application/json', responseJsonSchema: schema } }),
        })
        : await send(provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : `https://api.cloudflare.com/client/v4/accounts/${settings.cloudflareAccount}/ai/v1/chat/completions`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({ model, temperature: 0, max_completion_tokens: (q.maxAnswer ?? MAX_ANSWER) + THINKING, reasoning_effort: 'low', response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } }, messages: [{ role: 'system', content: q.system }, { role: 'user', content: q.input }] }),
        });
    } catch (e) { throw new ProviderDown(`${provider} did not answer (${e instanceof Error ? e.name : 'unknown'})`, 60_000); }
    if (!response.ok) {
      const after = Number(response.headers.get('retry-after'));
      // A refused key won't fix itself in a minute.
      const pause = response.status === 429 ? Math.min(after > 0 ? after * 1000 : 120_000, 86_400_000) : response.status === 401 || response.status === 403 ? 900_000 : 60_000;
      throw new ProviderDown(`${provider} answered ${response.status}`, pause);
    }
    const body = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[]; choices?: { message?: { content?: string } }[]; usage?: { neurons?: number } };
    return { text: provider === 'gemini' ? body.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '' : body.choices?.[0]?.message?.content ?? '', neurons: body.usage?.neurons };
  }

  /** Counts the request before it is made. Returns when to try again if there is no room. */
  async function book(provider: Provider, q: Ask<unknown>): Promise<{ cost: number; day: string } | { until: Date; busy: boolean }> {
    const at = now(), limits = settings.limits[provider], lane = q.lane ?? 'live';
    const paused = await counter(db.query, 'pause:' + provider);
    if (paused > at.getTime()) return { until: new Date(paused), busy: false };
    const minute = Math.floor(at.getTime() / 60_000), nextMinute = new Date((minute + 1) * 60_000 + 500), day = dayKey(provider, at);
    // Three characters a token is a careful estimate. Hindi script needs more, so it is counted by bytes.
    const input = Math.ceil(Buffer.byteLength(q.system + q.input + JSON.stringify(plainSchema(q.schema))) / 3);
    const cost = limits.cost(input, (q.maxAnswer ?? MAX_ANSWER) + (provider === 'gemini' ? 0 : THINKING));
    return db.tx(async query => {
      const refuse = (until: Date) => Object.assign(new Error('full'), { until });
      try {
        await query('SAVEPOINT booking');
        if (!await reserve(query, `${provider}:day:${day}:${lane}`, 1, limits.perDay[lane])) throw refuse(nextDay(provider, at));
        if (!await reserve(query, `${provider}:tokens:${day}`, cost, limits.costPerDay)) throw refuse(nextDay(provider, at));
        if (!await reserve(query, `${provider}:minute:${minute}`, 1, limits.perMinute)) throw refuse(nextMinute);
        if (!await reserve(query, `${provider}:minute-tokens:${minute}`, cost, limits.costPerMinute)) throw refuse(nextMinute);
        return { cost, day };
      } catch (e) {
        if (!(e instanceof Error && 'until' in e)) throw e;
        await query('ROLLBACK TO SAVEPOINT booking');
        return { until: e.until as Date, busy: (e.until as Date).getTime() === nextMinute.getTime() };
      }
    });
  }

  return {
    async ask<T>(q: Ask<T>): Promise<Answer<T>> {
      const line = order[q.role].filter(p => settings.keys[p]);
      if (!line.length) throw new AiWait(new Date(now().getTime() + 15 * 60_000), 'No AI key has been added yet');
      const waits: Date[] = [];
      let bad = false;
      for (const [n, provider] of line.entries()) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const booking = await book(provider, q);
          if ('until' in booking) {
            // Groq's daily limit is small, so a short queue is better than using it up.
            const next = line[n + 1];
            if (booking.busy && attempt === 0 && (!next || next === 'groq')) throw new AiWait(booking.until, `Waiting for a free ${provider} request`);
            waits.push(booking.until); break;
          }
          const started = Date.now();
          try {
            const { text, neurons } = await call(provider, q);
            // Cloudflare says what a request really cost, so the unused part of the booking is given back.
            if (provider === 'cloudflare' && neurons !== undefined && neurons < booking.cost) await db.query('UPDATE limits SET count=count-$1 WHERE key=$2', [Math.floor(booking.cost - neurons), `cloudflare:tokens:${booking.day}`]);
            const value = q.schema.parse(JSON.parse(text));
            return { value, provider, model: settings.models[provider], ms: Date.now() - started };
          } catch (e) {
            const message = e instanceof ProviderDown ? e.message : `${provider} gave an answer that failed the checks`;
            console.error('AI:', message);
            if (e instanceof ProviderDown) {
              const resume = now().getTime() + e.pauseMs;
              await setCounter(db.query, 'pause:' + provider, resume);
              waits.push(new Date(resume)); break;
            }
            bad = true;
            waits.push(new Date(now().getTime() + 5 * 60_000));
          }
        }
      }
      throw new AiWait(new Date(Math.min(...waits.map(d => d.getTime()))), bad ? 'The AI gave answers that failed the checks' : 'The free AI services are busy or used up', bad);
    },
  };
}

export async function usage(db: Db, settings: AiSettings, at = new Date()) {
  return Promise.all(providers.map(async provider => {
    const day = dayKey(provider, at), paused = await counter(db.query, 'pause:' + provider);
    return {
      provider, model: settings.models[provider], ready: !!settings.keys[provider], pausedUntil: paused > at.getTime() ? new Date(paused).toISOString() : null,
      live: { used: await counter(db.query, `${provider}:day:${day}:live`), cap: settings.limits[provider].perDay.live },
      eval: { used: await counter(db.query, `${provider}:day:${day}:eval`), cap: settings.limits[provider].perDay.eval },
    };
  }));
}
