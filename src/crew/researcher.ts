import { z } from 'zod';
import { SiteUnreadable } from '../fetch-site.ts';
import { business } from '../pricelist.ts';
import { DATA_RULE, short, type Job, type Result, type Tools } from './types.ts';

const answer = z.object({ facts: z.array(z.object({ fact: z.string().min(1), quote: z.string().min(1) })) });
const system = `You are the researcher at ${business.name}, ${business.about}. You get text from a customer's current website and what they want. ${DATA_RULE}
List at most 4 facts from the website that help someone prepare their quote, such as what the business does or which pages exist now.
- fact: one short sentence in simple English.
- quote: 3 to 12 words copied exactly from the website text that prove the fact.
Do not guess. Return an empty list if nothing is useful.`;
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export async function researcher(job: Job, tools: Tools): Promise<Result> {
  let text: string;
  try { text = await tools.readSite(job.website!); } catch (e) {
    const note = e instanceof SiteUnreadable ? e.message : 'The website could not be read.';
    return { stage: 'estimator', status: 'queued', state: { ...job.state, site: { read: false, note, facts: [] } }, said: [{ kind: 'skip', text: note + ' Carrying on without it.' }] };
  }
  const { value } = await tools.ai.ask({ system, input: JSON.stringify({ wants: job.state.brief?.wants, website: text }), schema: answer, prefer: 'gemini', lane: tools.lane });
  // A fact counts only if its quote really is on the page.
  const page = plain(text);
  const facts = value.facts.filter(f => plain(f.quote).length > 3 && page.includes(plain(f.quote))).slice(0, 4).map(f => ({ fact: short(f.fact, 200), quote: short(f.quote, 160) }));
  const note = facts.length ? `Read the website and noted ${facts.length} fact${facts.length === 1 ? '' : 's'}.` : 'Read the website. Nothing there changes the quote.';
  return { stage: 'estimator', status: 'queued', state: { ...job.state, site: { read: true, note, facts } }, said: [{ kind: 'done', text: note }] };
}
