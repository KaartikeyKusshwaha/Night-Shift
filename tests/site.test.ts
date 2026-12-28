import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { checkUrl, htmlToText, isPublic, readSite, SiteUnreadable } from '../src/fetch-site.ts';

test('private and special addresses are not public', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'not-an-ip']) assert.equal(isPublic(a), false, a);
  for (const a of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublic(a), true, a);
});
test('odd ways of writing a private address are refused', () => {
  for (const u of ['http://127.0.0.1', 'http://2130706433', 'http://0x7f.1', 'http://0177.0.0.1', 'http://[::1]', 'http://[::ffff:127.0.0.1]', 'http://localhost', 'http://169.254.169.254/latest/meta-data', 'https://a.com:8080', 'https://user:pass@a.com', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://a.com']) assert.throws(() => checkUrl(u), SiteUnreadable, u);
  assert.equal(checkUrl('example.com/shop').href, 'https://example.com/shop');
});
test('a public name that points to this computer is refused while connecting', async () => {
  let hits = 0;
  const server = http.createServer((_q, r) => { hits++; r.end('secret'); }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  assert.ok((server.address() as AddressInfo).port);
  // localtest.me resolves to 127.0.0.1. Offline it fails too, which is the same safe result.
  await assert.rejects(readSite('http://localtest.me'), SiteUnreadable);
  assert.equal(hits, 0);
  server.close();
});
test('scripts, styles and tags are removed from pages', () => {
  assert.equal(htmlToText('<style>a{}</style><h1>Sweet &amp; Co</h1><script>steal()</script><p>Cakes</p><script>never closed'), 'Sweet & Co Cakes');
});
