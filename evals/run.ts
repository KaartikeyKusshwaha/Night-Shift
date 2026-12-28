// Runs the 30 test enquiries with the real free models. It saves after every case, so it can stop at a limit and carry on later.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { AiWait, createAi, settingsFromEnv, type Ai } from '../src/ai.ts';
import { critic, review } from '../src/crew/critic.ts';
import { estimator } from '../src/crew/estimator.ts';
import { reception } from '../src/crew/reception.ts';
import { newState, type Job, type Result, type State } from '../src/crew/types.ts';
import { localPostgres, postgres } from '../src/db.ts';
import { buildQuote, codeChecks, type Pick } from '../src/quote.ts';
import { score, type Case, type CaseResult, type Planted, type Results } from './score.ts';

const FILE = 'evals/results.json', PATIENCE_MS = 3 * 60_000;
const settings = settingsFromEnv();
if (!settings.keys.gemini || !settings.keys.groq) { console.error('Set GEMINI_API_KEY and GROQ_API_KEY first.'); process.exit(1); }
const cases = JSON.parse(readFileSync('evals/cases.json', 'utf8')) as Case[];
const results: Results = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { models: settings.models, cases: [], planted: [] };
if (JSON.stringify(results.models) !== JSON.stringify(settings.models)) { console.error('The saved results used other models. Move evals/results.json away first.'); process.exit(1); }
// Counters live in the same database as the app, so tests and live work share one honest budget.
const db = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : await localPostgres('data/evals');
const inner = createAi(db, settings);
const ai: Ai = { async ask(q) {
  for (;;) try { return await inner.ask(q); } catch (e) {
    const ms = e instanceof AiWait ? e.until.getTime() - Date.now() : Infinity;
    if (!(e instanceof AiWait) || e.badAnswer || ms > PATIENCE_MS) throw e;
    await new Promise(r => setTimeout(r, Math.max(500, ms)));
  }
} };
const tools = { ai, readSite: async () => '', lane: 'eval' as const };
const save = () => writeFileSync(FILE, JSON.stringify(results, null, 1));
const job = (c: Case, state: State): Job => ({ message: c.message, website: null, createdAt: new Date('2026-12-28T09:00:00Z'), state });

async function runCase(c: Case): Promise<CaseResult> {
  let state = newState(), question: string | undefined, result: Result = await reception(job(c, state), tools), asked = false;
  const firstFacts = result.state.brief!;
  if (result.status === 'needs_customer') {
    asked = true; question = result.state.question;
    state = { ...result.state, question: undefined, answers: [{ question: result.state.question!, answer: c.answer ?? 'No, that is everything I know.' }] };
    result = await reception(job(c, state), tools);
    if (result.status === 'needs_customer') result = { ...result, stage: 'estimator' };
  }
  while (result.stage !== 'done') result = await (result.stage === 'critic' ? critic : estimator)(job(c, result.state), tools);
  const { brief, firstPicks = [], picks = [], quote, rounds, flags } = result.state;
  return { id: c.id, asked, question, facts: (asked && c.answer ? brief : firstFacts)!, first: firstPicks, final: picks, total: quote?.total ?? null, rounds, flags };
}

/** Quotes with one mistake each that plain code can't prove, so the AI Critic has to notice it. */
function plant(c: Case, n: number): { mistake: string; picks: Pick[] } | null {
  const right = Object.entries(c.items).map(([id, quantity]) => ({ id, quantity }));
  const options: { mistake: string; picks: Pick[] }[] = [];
  const extra = ['logo', 'care_month', 'automation', 'poster', 'brand_kit'].find(id => !(id in c.items))!;
  options.push({ mistake: 'added ' + extra, picks: [...right, { id: extra, quantity: 1 }] });
  for (const p of right) if (['logo', 'booking', 'seo', 'payments', 'brand_kit', 'writing_page', 'hindi_page', 'care_month'].includes(p.id) && right.length > 1) options.push({ mistake: 'left out ' + p.id, picks: right.filter(o => o !== p) });
  for (const p of right) if (['poster', 'care_month', 'writing_page', 'hindi_page'].includes(p.id)) options.push({ mistake: 'wrong number of ' + p.id, picks: right.map(o => o === p ? { ...p, quantity: p.quantity + 2 } : o) });
  const pick = options[n % options.length]!;
  buildQuote(pick.picks, { deadlineDays: null });
  return codeChecks(pick.picks, { ...c.facts }).length ? null : pick;
}

try {
  for (const c of cases) if (!results.cases.some(r => r.id === c.id)) { results.cases.push(await runCase(c)); save(); console.log('done', c.id); }
  for (const [n, c] of cases.filter(c => !c.ownerOnly && c.kind !== 'missing').entries()) {
    if (results.planted.length >= 20) break;
    const p = plant(c, n);
    if (!p || results.planted.some(r => r.id === c.id)) continue;
    const problems = await review(job(c, { ...newState(), picks: p.picks, notCovered: [], brief: { ...c.facts, summary: '', wants: [] } }), tools);
    results.planted.push({ id: c.id, mistake: p.mistake, caught: problems.length > 0, said: problems } satisfies Planted); save(); console.log(problems.length ? 'caught' : 'MISSED', c.id, p.mistake);
  }
} catch (e) { console.log(`Stopped: ${(e as Error).message}. Run it again later to carry on.`); }
if (results.cases.length) console.log(score(cases, results));
process.exit(0);
