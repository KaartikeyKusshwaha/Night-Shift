import { z } from 'zod';
import { business } from '../pricelist.ts';
import { DATA_RULE, short, type Job, type Tools } from './types.ts';

const answer = z.object({ message: z.string().min(20) });
const system = `You write one follow-up for ${business.name}, ${business.about}. The customer got a quote three days ago and has not replied. ${DATA_RULE}
Write 2 or 3 friendly, plain sentences in English. Mention what they asked for and offer to answer questions. Do not mention prices, discounts, deadlines or anything not in the input. No greeting, sign-off, links or pressure.`;

export async function followup(job: Job, tools: Tools): Promise<string> {
  const { value } = await tools.ai.ask({ system, input: JSON.stringify({ summary: job.state.brief?.summary, wants: job.state.brief?.wants }), schema: answer, prefer: 'gemini', lane: tools.lane, maxAnswer: 250 });
  // No link or price can slip into a customer's message.
  const clean = value.message.replace(/https?:\/\/\S+/gi, '').trim();
  return /[₹%]|\brs\.?\s?\d/i.test(clean) ? 'I wanted to check whether you had a chance to look at the quote. I am happy to answer any questions or change what is included.' : short(clean, 600);
}
