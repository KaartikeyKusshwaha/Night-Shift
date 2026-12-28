import assert from 'node:assert/strict';
import { test } from 'node:test';
import { items } from '../src/pricelist.ts';
import { BadQuote, buildQuote, codeChecks } from '../src/quote.ts';
const none = { pages: null, products: null, deadlineDays: null };

test('a 5-page website costs the first 3 pages plus 2 more', () => {
  const q = buildQuote([{ id: 'site_base', quantity: 1 }, { id: 'site_page', quantity: 2 }], { deadlineDays: null });
  assert.equal(q.total, 19000);
});
test('bundle, rush and owner discount apply in a fixed order', () => {
  const q = buildQuote([{ id: 'shop_base', quantity: 1 }, { id: 'brand_kit', quantity: 1 }, { id: 'logo', quantity: 2 }], { deadlineDays: 7, discountPercent: 10 });
  assert.deepEqual([q.subtotal, q.bundle, q.rush, q.discount, q.total], [53000, 2650, 10070, 6042, 54378]);
  assert.equal(q.total, q.subtotal - q.bundle + q.rush - q.discount);
});
test('the bundle starts at exactly 50,000 and rush ends after 7 days', () => {
  assert.equal(buildQuote([{ id: 'automation', quantity: 5 }, { id: 'site_base', quantity: 1 }], { deadlineDays: 8 }).rush, 0);
  assert.equal(buildQuote([{ id: 'automation', quantity: 4 }, { id: 'shop_base', quantity: 1 }], { deadlineDays: null }).bundle, 3000);
  assert.equal(buildQuote([{ id: 'automation', quantity: 6 }], { deadlineDays: null }).bundle, 0);
});
test('invented items, repeats, bad quantities and wrong pairs are refused', () => {
  const bad = [[], [{ id: 'free_ipad', quantity: 1 }], [{ id: 'logo', quantity: 1 }, { id: 'logo', quantity: 1 }], ...[0, -1, 1.5, 999, NaN].map(quantity => [{ id: 'logo', quantity }]), [{ id: 'site_page', quantity: 2 }], [{ id: 'site_base', quantity: 1 }, { id: 'site_onepage', quantity: 1 }], [{ id: 'shop_base', quantity: 1 }, { id: 'payments', quantity: 1 }]];
  for (const picks of bad) assert.throws(() => buildQuote(picks, { deadlineDays: null }), BadQuote);
  for (const discountPercent of [-1, 41, 2.5]) assert.throws(() => buildQuote([{ id: 'logo', quantity: 1 }], { deadlineDays: null, discountPercent }), BadQuote);
});
test('code catches wrong page and product counts without an AI', () => {
  const site = (extra: number) => [{ id: 'site_base', quantity: 1 }, ...(extra ? [{ id: 'site_page', quantity: extra }] : [])];
  assert.deepEqual(codeChecks(site(2), { ...none, pages: 5 }), []);
  assert.match(codeChecks(site(2), { ...none, pages: 3 })[0]!, /asked for 3 pages, but the quote covers 5/);
  assert.deepEqual(codeChecks(site(0), { ...none, pages: 2 }), []);
  assert.equal(codeChecks(site(0), { ...none, pages: 1 }).length, 1);
  const shop = (blocks: number) => [{ id: 'shop_base', quantity: 1 }, ...(blocks ? [{ id: 'shop_products', quantity: blocks }] : [])];
  assert.deepEqual(codeChecks(shop(4), { ...none, products: 55 }), []);
  assert.deepEqual(codeChecks(shop(0), { ...none, products: 20 }), []);
  assert.equal(codeChecks(shop(0), { ...none, products: 21 }).length, 1);
});
test('every price is a whole, positive number of rupees', () => { for (const i of items) assert.ok(Number.isInteger(i.price) && i.price > 0 && i.max > 0); });
