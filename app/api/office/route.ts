import { cookies } from 'next/headers';
import { usage } from '../../../src/ai.ts';
import { validSession } from '../../../src/auth.ts';
import { body, reply, sameOrigin, server } from '../../../src/server.ts';
import { approve, decideFollowUp, isId, officeView, Refused, reject, settleMessage } from '../../../src/service.ts';

export const maxDuration = 300;
const guard = async () => { if (!validSession((await cookies()).get('office')?.value)) throw new Refused('Please sign in.', 401); };
const view = async () => {
  const { db, settings, config } = await server();
  return { ...await officeView(db), usage: await usage(db, settings), n8n: !!process.env.N8N_URL, perDay: config.perDay };
};
export type OfficeData = Awaited<ReturnType<typeof view>>;

export const GET = () => reply(async () => { await guard(); const { rescue, wakeN8n } = await server(); wakeN8n(); rescue(); return view(); });
export const POST = (request: Request) => reply(async () => {
  await guard();
  if (!sameOrigin(request)) throw new Refused('Invalid origin.', 403);
  const { db, config, kick } = await server(), input = await body(request), now = new Date(), { id, action } = input;
  if (!isId(id)) throw new Refused('Choose an enquiry first.');
  if (action === 'approve') await approve(db, id, input, config, now);
  else if (action === 'reject') await reject(db, id, now);
  else if (action === 'nudge' || action === 'skip-nudge') await decideFollowUp(db, id, action === 'nudge', config, now);
  else if (action === 'resend' || action === 'delivered') await settleMessage(db, id, action, now);
  else throw new Refused('That action does not exist.');
  kick();
  return view();
});
