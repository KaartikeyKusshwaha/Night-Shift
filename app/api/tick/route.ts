import { sameSecret } from '../../../src/auth.ts';
import { reply, server } from '../../../src/server.ts';
import { draftFollowUps, Refused, summary } from '../../../src/service.ts';

export const maxDuration = 300;
/** Called by the schedule. It resumes waiting work, drafts follow-ups and queues the morning summary. `?summary=now` skips the wait for morning. */
export const POST = (request: Request) => reply(async () => {
  if (!sameSecret(request.headers.get('x-night-shift'), process.env.TICK_SECRET)) throw new Refused('Not allowed.', 401);
  const began = Date.now(), { db, tools, config, kick } = await server(), clock = () => new Date();
  const followUps = await draftFollowUps(db, tools, clock);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(clock()));
  const now = new URL(request.url).searchParams.get('summary') === 'now';
  const summaryQueued = now || (hour >= 6 && hour < 12) ? !!await summary(db, config, clock()) : false;
  kick(began);
  return { followUps, summaryQueued };
});
