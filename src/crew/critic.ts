import { z } from 'zod';
import { business, itemById, items } from '../pricelist.ts';
import { codeChecks } from '../quote.ts';
import { customerWords, DATA_RULE, short, type Job, type Result, type State, type Tools } from './types.ts';

export const MAX_ROUNDS = 2;
const answer = z.object({ problems: z.array(z.string()) });
const system = `You check quotes at ${business.name}, ${business.about}, before the owner sees them. Compare the quote with the customer's own words. ${DATA_RULE}
Report a problem only if the quote is wrong:
- something the customer asked for is missing, although the studio sells it and it is not under notCovered
- something is quoted that the customer did not ask for
- a quantity does not match the customer's words
Counting rules: site_base includes 3 pages and a contact form, and site_page adds 1 page. shop_base includes 20 products, payments and all shop pages, and shop_products adds 10 products.
The studio sells: ${items.map(i => i.name).join('; ')}.
Do not report prices, discounts, deadlines, style, or missing details the customer never gave.
problems: at most 3, one short sentence each, saying what they asked for and what was quoted. Return an empty list if the quote is right.`;

export async function review(job: Job, tools: Tools): Promise<string[]> {
  const { picks = [], brief, notCovered } = job.state;
  const proven = codeChecks(picks, brief ?? { pages: null, products: null, deadlineDays: null });
  if (proven.length) return proven;
  const quote = picks.map(p => ({ id: p.id, item: itemById.get(p.id)?.name, quantity: p.quantity }));
  const { value } = await tools.ai.ask({ system, input: JSON.stringify({ ...customerWords(job), quote, notCovered }), schema: answer, role: 'checker', lane: tools.lane, maxAnswer: 350 });
  return value.problems.filter(p => p.trim()).slice(0, 3).map(p => short(p.trim(), 240));
}

/** Everything the owner should look at before approving. */
export function ownerFlags(state: State): string[] {
  const flags = [...state.flags], asked = state.brief?.discountPercent;
  if (asked !== null && asked !== undefined) flags.push(asked > 0 ? `They want ${asked}% off. No discount has been added.` : 'They want a discount. None has been added.');
  if (state.notCovered.length) flags.push('Not on the price list: ' + state.notCovered.join('; ') + '.');
  return flags;
}

export async function critic(job: Job, tools: Tools): Promise<Result> {
  const { state } = job, problems = await review(job, tools);
  if (!problems.length) return { stage: 'done', status: 'ready', state: { ...state, problems: [], flags: ownerFlags(state) }, said: [{ kind: 'done', text: 'Checked against the enquiry. No mistakes found.' }] };
  const said = problems.map(text => ({ kind: 'problem' as const, text }));
  if (state.rounds < MAX_ROUNDS) return { stage: 'estimator', status: 'queued', state: { ...state, problems, rounds: state.rounds + 1 }, said };
  return { stage: 'done', status: 'ready', state: { ...state, problems, flags: [...ownerFlags(state), ...problems.map(p => 'Not settled by the crew: ' + p)] }, said: [...said, { kind: 'problem', text: 'Still not right after two corrections. Passed to the owner.' }] };
}
