import { body, reply, sameOrigin, server } from '../../../../src/server.ts';
import { answer, customerView, decide, isId, Refused } from '../../../../src/service.ts';

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };
export const GET = (_request: Request, { params }: Context) => reply(async () => {
  const { id } = await params, { db, rescue } = await server(), view = isId(id) ? await customerView(db, id) : null;
  if (!view) throw new Refused('No enquiry has this link.', 404);
  if (view.status === 'queued' || view.status === 'waiting') rescue();
  return view;
});
export const POST = (request: Request, { params }: Context) => reply(async () => {
  const { id } = await params;
  if (!sameOrigin(request)) throw new Refused('Invalid origin.', 403);
  if (!isId(id)) throw new Refused('No enquiry has this link.', 404);
  const { db, kick } = await server(), input = await body(request);
  if ('answer' in input) { await answer(db, id, input.answer, new Date()); kick(); } else await decide(db, id, input.choice, new Date());
  return customerView(db, id);
});
