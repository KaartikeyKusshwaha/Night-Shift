import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const MAX_BYTES = 500_000, TIMEOUT_MS = 8_000, MAX_REDIRECTS = 3, MAX_TEXT = 4_000;
export class SiteUnreadable extends Error {}

const blocked4 = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) blocked4.addSubnet(net, bits, 'ipv4');
const public6 = new BlockList(); public6.addSubnet('2000::', 3, 'ipv6');
const blocked6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked6.addSubnet(net, bits, 'ipv6');

/** True only for addresses on the open internet. */
export function isPublic(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !blocked4.check(address, 'ipv4');
  if (kind === 6) return public6.check(address, 'ipv6') && !blocked6.check(address, 'ipv6');
  return false;
}

export function checkUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw); } catch { throw new SiteUnreadable('That is not a web address.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) throw new SiteUnreadable('Only ordinary web addresses can be read.');
  if (isIP(host) ? !isPublic(host) : !host.includes('.')) throw new SiteUnreadable('That address is not on the public internet.');
  return url;
}

// The address is checked while connecting, so a name can't pass the check and then point somewhere private.
const safeLookup: import('node:net').LookupFunction = (hostname, options, done) => {
  dns.lookup(hostname, { ...options, all: true }, (error, found) => {
    if (error) return done(error, '', 4);
    const list = found as unknown as dns.LookupAddress[];
    if (!list.length || list.some(a => !isPublic(a.address))) return done(Object.assign(new Error('private address'), { code: 'EPRIVATE' }), '', 4);
    if (options.all) return (done as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    done(null, list[0]!.address, list[0]!.family);
  });
};

function get(url: URL, signal: AbortSignal): Promise<{ redirect?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const fail = (message: string) => reject(new SiteUnreadable(message));
    const request = (url.protocol === 'https:' ? https : http).get(url, { lookup: safeLookup, signal, headers: { 'User-Agent': 'NightShiftReader/1.0', Accept: 'text/html,text/plain', 'Accept-Encoding': 'identity' } }, response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) { response.destroy(); return resolve({ redirect: response.headers.location, body: '' }); }
      if (status !== 200) { response.destroy(); return fail(`The website answered with error ${status}.`); }
      if (!/^text\/(html|plain)/i.test(response.headers['content-type'] ?? '')) { response.destroy(); return fail('The website did not return a readable page.'); }
      const chunks: Buffer[] = []; let size = 0;
      const finish = () => resolve({ body: Buffer.concat(chunks).toString('utf8') });
      response.on('data', (chunk: Buffer) => { chunks.push(chunk); size += chunk.length; if (size >= MAX_BYTES) { finish(); response.destroy(); } });
      response.on('end', finish);
      response.on('error', () => fail('The website stopped answering.'));
    });
    request.on('error', () => fail('The website could not be reached.'));
  });
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'", rsquo: '’', ndash: '–', mdash: '—' };
export function htmlToText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&(#?\w+);/g, (all, name: string) => entities[name.toLowerCase()] ?? all).replace(/\s+/g, ' ').trim();
}

export async function readSite(raw: string): Promise<string> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = checkUrl(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { redirect, body } = await get(url, signal);
    if (!redirect) {
      const text = htmlToText(body).slice(0, MAX_TEXT);
      if (text.length < 40) throw new SiteUnreadable('The website has almost no readable text.');
      return text;
    }
    let next: string;
    try { next = new URL(redirect, url).href; } catch { throw new SiteUnreadable('The website redirects to a broken address.'); }
    url = checkUrl(next);
  }
  throw new SiteUnreadable('The website redirects too many times.');
}
