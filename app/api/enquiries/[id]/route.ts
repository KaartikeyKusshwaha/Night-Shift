import { body, reply, sameOrigin, server } from '../../../../src/server.ts';
import { answer, customerView, decide, isId, Refused } from '../../../../src/service.ts';

type Context = { params: Promise<{ id: string }> };
export const GET = (_request: Request, { params }: Context) => reply(async () => {
  const { id } = await params, view = isId(id) ? await customerView((await server()).db, id) : null;
  if (!view) throw new Refused('No enquiry has this link.', 404);
  return view;
});
export const POST = (request: Request, { params }: Context) => reply(async () => {
  const { id } = await params;
  if (!sameOrigin(request)) throw new Refused('Invalid origin.', 403);
  if (!isId(id)) throw new Refused('No enquiry has this link.', 404);
  const { db, kick } = await server(), input = await body(request);
  if ('answer' in input) { await answer(db, id, input.answer, new Date()); void kick(); } else await decide(db, id, input.choice, new Date());
  return customerView(db, id);
});
