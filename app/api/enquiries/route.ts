import { body, reply, sameOrigin, server, visitorOf } from '../../../src/server.ts';
import { Refused, submit } from '../../../src/service.ts';

export const POST = (request: Request) => reply(async () => {
  if (!sameOrigin(request)) throw new Refused('Invalid origin.', 403);
  const { db, config, kick } = await server();
  const result = await submit(db, await body(request), visitorOf(request), config, new Date());
  void kick();
  return result;
});
