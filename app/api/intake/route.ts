import { sameSecret } from '../../../src/auth.ts';
import { body, reply, server } from '../../../src/server.ts';
import { Refused, submit } from '../../../src/service.ts';

export const maxDuration = 300;
/** Enquiries that n8n collects from other places. */
export const POST = (request: Request) => reply(async () => {
  if (!sameSecret(request.headers.get('x-night-shift'), process.env.N8N_SECRET)) throw new Refused('Not allowed.', 401);
  const { db, config, kick } = await server(), input = await body(request);
  const result = await submit(db, input, 'n8n:' + String(input.email ?? input.name ?? ''), config, new Date(), 'n8n');
  kick();
  return { ...result, link: `${config.origin}/e/${result.id}` };
});
