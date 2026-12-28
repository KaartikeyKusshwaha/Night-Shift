import type { Facts, Pick } from '../src/quote.ts';

type AllFacts = Facts & { discountPercent: number | null };
export type Case = { id: string; kind: string; message: string; asks: boolean; answer?: string; facts: AllFacts; items: Record<string, number>; ownerOnly: boolean };
export type CaseResult = { id: string; asked: boolean; question?: string; facts: AllFacts; first: Pick[]; final: Pick[]; total: number | null; rounds: number; flags: string[] };
export type Planted = { id: string; mistake: string; caught: boolean; said: string[] };
export type Results = { models: Record<string, string>; cases: CaseResult[]; planted: Planted[] };

export const sameItems = (picks: Pick[], right: Record<string, number>) => picks.length === Object.keys(right).length && picks.every(p => right[p.id] === p.quantity);
const percent = (n: number, of: number) => of ? `${n} of ${of} (${Math.round((n / of) * 100)}%)` : 'not run';

/** A quote counts as right only if every item and every quantity matches. */
export function score(cases: Case[], { models, cases: done, planted }: Results): string {
  const byId = new Map(cases.map(c => [c.id, c])), fields = ['pages', 'products', 'deadlineDays', 'discountPercent'] as const;
  let right = 0, total = 0, asks = 0, first = 0, final = 0, quoted = 0, broken = 0;
  const wrong: string[] = [];
  for (const r of done) {
    const c = byId.get(r.id)!;
    for (const f of fields) { total++; if (r.facts[f] === c.facts[f]) right++; else wrong.push(`${r.id}: Reception read ${f} as ${r.facts[f]}, expected ${c.facts[f]}`); }
    if (r.asked === c.asks) asks++; else wrong.push(`${r.id}: Reception ${r.asked ? `asked a question it did not need: "${r.question ?? ''}"` : 'did not ask for a missing detail'}`);
    quoted++;
    const a = sameItems(r.first, c.items), b = sameItems(r.final, c.items);
    if (a) first++; if (b) final++; if (a && !b) broken++;
    if (!b) wrong.push(`${r.id}: final quote ${r.final.map(p => p.id + ' ' + p.quantity).join(', ') || 'empty'}, expected ${Object.entries(c.items).map(e => e.join(' ')).join(', ') || 'empty'}`);
  }
  return ['', `Models: ${Object.values(models).join(', ')}`, `Enquiries run: ${done.length} of ${cases.length}`,
    `Reception, facts right: ${percent(right, total)}`, `Reception, asked only when needed: ${percent(asks, done.length)}`,
    `Quotes right WITHOUT the Critic: ${percent(first, quoted)}`, `Quotes right WITH the Critic: ${percent(final, quoted)}`, `Right quotes the Critic made wrong: ${broken}`,
    `Planted mistakes the AI Critic caught: ${percent(planted.filter(p => p.caught).length, planted.length)}`,
    `Replies with more than the one real complaint: ${planted.filter(p => p.said.length > 1).length} of ${planted.length}`,
    `Right quotes sent back for no reason: ${done.filter(r => r.rounds > 0 && sameItems(r.first, byId.get(r.id)!.items)).length} of ${done.length}`,
    ...(wrong.length ? ['', 'What went wrong:', ...wrong.map(w => '- ' + w)] : []), ...planted.filter(p => !p.caught).map(p => `- ${p.id}: missed "${p.mistake}"`)].join('\n');
}
