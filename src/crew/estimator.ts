import { z } from 'zod';
import { business, items } from '../pricelist.ts';
import { BadQuote, buildQuote, rupees } from '../quote.ts';
import { customerWords, DATA_RULE, short, type Job, type Result, type Tools } from './types.ts';

const ids = items.map(i => i.id) as [string, ...string[]];
const answer = z.object({ items: z.array(z.object({ id: z.enum(ids), quantity: z.int() })), notCovered: z.array(z.string()) });
const list = items.map(i => `${i.id} | ${i.name} | per ${i.unit} | max ${i.max} | ${i.covers}${i.needs ? ` | only with ${i.needs}` : ''}${i.notWith ? ` | never with ${i.notWith}` : ''}`).join('\n');
const system = `You are the estimator at ${business.name}, ${business.about}. Choose items and quantities from the price list for a customer. ${DATA_RULE}
Price list:
${list}
Rules:
- Quote only what the customer asked for. Never add extras they did not mention.
- A website with 2 or more pages is one site_base, which includes 3 pages, plus one site_page for each page after the third. 5 pages means site_base 1 and site_page 2.
- A shop is one shop_base, which includes 20 products and every shop page, plus one shop_products for each further 10 products, rounded up.
- hindi_page and writing_page are counted per page. If they want them for the whole site, use the number of pages.
- Use each id once. Give the quantity, never a price or a discount.
- If some of their requests are on the price list and others are not, still quote the ones that are.
- notCovered: things they asked for that no item covers, in a few words each. Do not list discounts, deadlines or questions.
- If problemsToFix is not empty, correct those problems in your new answer.`;

// The rules above forbid these, but the model sometimes lists them anyway. An entry goes only if every word is about timing or a discount.
const TERMS = /^(?:(?:an?|the|of|in|within|by|for|about|around|before|end|next|this|is|be|to|it|on|needed?|ready|done|delivery|delivered|completion|completed|turnaround|time|date|frame|one|two|three|four|five|six|seven|ten|\d+%?|percent|deadline|timeline|timeframe|urgent|urgently|asap|rush|days?|weeks?|months?|discount|off|request(?:ed)?)[\s:.,()-]*)+$/i;
const SUBJECT = /\b(?:deadline|timeline|timeframe|turnaround|urgent|urgently|asap|rush|days?|weeks?|months?|discount)\b|%/i;
export const onlyTerms = (text: string) => SUBJECT.test(text) && TERMS.test(text.trim());

export async function estimator(job: Job, tools: Tools): Promise<Result> {
  const { state } = job;
  const input = { ...customerWords(job), facts: state.brief, website: state.site?.facts.map(f => f.fact), previousItems: state.problems.length ? state.picks : undefined, problemsToFix: state.problems };
  const { value } = await tools.ai.ask({ system, input: JSON.stringify(input), schema: answer, role: 'maker', lane: tools.lane });
  const picks = value.items, notCovered = value.notCovered.filter(n => !onlyTerms(n)).map(n => short(n, 160)).slice(0, 8);
  const next = { ...state, picks, notCovered, firstPicks: state.firstPicks ?? picks, quote: undefined };
  if (!picks.length) return { stage: 'critic', status: 'queued', state: next, said: [{ kind: 'done', text: 'Nothing on the price list seems to match. Asking the Critic to check.' }] };
  let text = 'Chose the items, but they break a price list rule.';
  try {
    const quote = buildQuote(picks, { deadlineDays: state.brief?.deadlineDays ?? null });
    Object.assign(next, { quote });
    text = `${state.rounds ? 'Fixed. New total' : 'Quote drafted. Total'}: ${rupees(quote.total)}.`;
  } catch (e) { if (!(e instanceof BadQuote)) throw e; }
  return { stage: 'critic', status: 'queued', state: next, said: [{ kind: 'done', text }] };
}
