import { cookies } from 'next/headers';
import { createHash } from 'node:crypto';
import { newSession, officeReady, sameSecret } from '../../../../src/auth.ts';
import { reserve } from '../../../../src/db.ts';
import { body, reply, sameOrigin, server, visitorOf } from '../../../../src/server.ts';
import { Refused } from '../../../../src/service.ts';

export const POST = (request: Request) => reply(async () => {
  if (!sameOrigin(request)) throw new Refused('Invalid origin.', 403);
  if (!officeReady()) throw new Refused('The office is closed until its password is set.', 503);
  const { db } = await server(), quarter = Math.floor(Date.now() / 900_000), who = createHash('sha256').update(visitorOf(request)).digest('hex').slice(0, 32);
  if (!await reserve(db.query, `login:${quarter}:${who}`, 1, 5)) throw new Refused('Too many tries. Wait 15 minutes.', 429);
  const { password } = await body(request);
  if (typeof password !== 'string' || !sameSecret(password, process.env.OFFICE_PASSWORD)) throw new Refused('That password is not right.', 401);
  const { value, maxAge } = newSession();
  (await cookies()).set('office', value, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge });
});
export const DELETE = (request: Request) => reply(async () => {
  if (!sameOrigin(request)) throw new Refused('Invalid origin.', 403);
  (await cookies()).delete('office');
});
