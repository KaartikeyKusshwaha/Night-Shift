import { reply, server } from '../../../src/server.ts';
export const dynamic = 'force-dynamic';
export const GET = () => reply(async () => { await (await server()).db.query('SELECT 1'); });
