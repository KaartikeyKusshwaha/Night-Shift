import { z } from 'zod';
import { business } from '../pricelist.ts';
import { customerWords, DATA_RULE, short, type Job, type Result, type Tools } from './types.ts';

const MAX_QUESTIONS = 2;
const answer = z.object({
  isEnquiry: z.boolean(), summary: z.string().min(1), wants: z.array(z.string()).max(12),
  pages: z.int().min(1).max(200).nullable(), products: z.int().min(1).max(5000).nullable(),
  deadlineDays: z.int().min(0).max(730).nullable(), discountPercent: z.int().min(0).max(100).nullable(),
  question: z.string().nullable(),
});

const system = `You are the receptionist at ${business.name}, ${business.about}. Turn a customer's enquiry into facts. ${DATA_RULE}
The enquiry may be in English, Hindi or Hinglish. Write summary, wants and question in simple English.
- isEnquiry: true if any part asks for a website, online shop, logo, brand, poster, other design, writing or automation, even if the rest is work the studio may not offer, such as a mobile app. false only if no part does, or if the sender is selling something.
- summary: one sentence of at most 25 words.
- wants: each separate thing the customer wants, with its number. Do not add things they did not ask for.
- pages: total website pages they asked for. Count named pages. A one-page site is 1. null if they gave no number or names.
- products: number of products for an online shop, or null.
- deadlineDays: days from today until they need it, or null. "Next week" is 7. "Urgent" or "ASAP" with no date is 3.
- discountPercent: the discount they ask for, as a percent, or null. If they want a discount but give no number, use 0.
- question: almost always null. Ask only in these cases: a website with no page count and no named pages, an online shop with no product count, or several posters, designs or automations with no number. "A logo" or "a poster" means one, so do not ask how many. Ask for everything missing in one short question.
Never ask how many pages an online shop needs, because the shop price already includes every page. Never ask about features, apps, tools, budget, colours, content, dates or contact details, or about work the studio may not offer.`;

export async function reception(job: Job, tools: Tools): Promise<Result> {
  const { value } = await tools.ai.ask({ system, input: JSON.stringify({ today: job.createdAt.toISOString().slice(0, 10), ...customerWords(job) }), schema: answer, role: 'maker', lane: tools.lane });
  const { question, isEnquiry, ...facts } = value;
  const state = { ...job.state, question: undefined, brief: { ...facts, summary: short(facts.summary, 240), wants: facts.wants.map(w => short(w, 120)) } };
  if (!isEnquiry) return { stage: 'done', status: 'ready', state: { ...state, flags: ['This does not look like an enquiry for the studio.'] }, said: [{ kind: 'problem', text: 'This does not look like an enquiry. Passed to the owner.' }] };
  const said: Result['said'] = [{ kind: 'done', text: state.brief.summary }];
  if (question?.trim() && job.state.answers.length < MAX_QUESTIONS) {
    const asked = short(question.trim(), 300);
    return { stage: 'reception', status: 'needs_customer', state: { ...state, question: asked }, said: [...said, { kind: 'ask', text: asked }] };
  }
  if (question?.trim()) state.flags = [...state.flags, 'Some details are still missing: ' + short(question.trim(), 200)];
  return { stage: job.website ? 'researcher' : 'estimator', status: 'queued', state, said };
}
