import type { NextConfig } from 'next';
const dev = process.env.NODE_ENV === 'development';
const csp = `default-src 'self'; script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'${dev ? ' ws:' : ''}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
export default {
  poweredByHeader: false,
  agentRules: false,
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  headers: async () => [{ source: '/:path*', headers: [
    { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Frame-Options', value: 'DENY' },
  ] }, { source: '/(e|office)/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex' }] }],
} satisfies NextConfig;
