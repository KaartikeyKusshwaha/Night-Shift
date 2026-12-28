/** Picks up unfinished work as soon as the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const { server } = await import('./src/server.ts');
  server().then(s => s.kick()).catch(e => console.error('Start-up:', e instanceof Error ? e.message : 'unknown'));
}
