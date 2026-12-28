import { itemById, PAGES_INCLUDED, PRODUCT_BLOCK, PRODUCTS_INCLUDED, rules } from './pricelist.ts';

export type Pick = { id: string; quantity: number };
export type Line = { id: string; name: string; unit: string; quantity: number; price: number; amount: number };
export type Quote = { lines: Line[]; subtotal: number; bundle: number; rush: number; discount: number; total: number };
export type Facts = { pages: number | null; products: number | null; deadlineDays: number | null };

export class BadQuote extends Error {}

/** All money is whole rupees and is worked out here, never by an AI. */
export function buildQuote(picks: readonly Pick[], opts: { deadlineDays: number | null; discountPercent?: number }): Quote {
  if (!picks.length) throw new BadQuote('A quote needs at least one item.');
  const seen = new Set<string>();
  const lines = picks.map(({ id, quantity }) => {
    const item = itemById.get(id);
    if (!item) throw new BadQuote(`"${id}" is not on the price list.`);
    if (seen.has(id)) throw new BadQuote(`${item.name} is listed twice.`);
    seen.add(id);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > item.max) throw new BadQuote(`${item.name}: quantity must be a whole number from 1 to ${item.max}.`);
    return { id, name: item.name, unit: item.unit, quantity, price: item.price, amount: item.price * quantity };
  });
  for (const id of seen) {
    const item = itemById.get(id)!;
    if (item.needs && !seen.has(item.needs)) throw new BadQuote(`${item.name} needs ${itemById.get(item.needs)!.name}.`);
    if (item.notWith && seen.has(item.notWith)) throw new BadQuote(`${item.name} can't be combined with ${itemById.get(item.notWith)!.name}.`);
  }
  const discountPercent = opts.discountPercent ?? 0;
  if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > rules.maxOwnerDiscount) throw new BadQuote(`Discount must be a whole number from 0 to ${rules.maxOwnerDiscount}%.`);
  const percent = (amount: number, p: number) => Math.round((amount * p) / 100);
  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const bundle = subtotal >= rules.bundleFrom ? percent(subtotal, rules.bundlePercent) : 0;
  const rush = opts.deadlineDays !== null && opts.deadlineDays <= rules.rushDays ? percent(subtotal - bundle, rules.rushPercent) : 0;
  const discount = percent(subtotal - bundle + rush, discountPercent);
  return { lines, subtotal, bundle, rush, discount, total: subtotal - bundle + rush - discount };
}

/** Mistakes that plain code can prove. These run before the AI Critic is asked. */
export function codeChecks(picks: readonly Pick[], facts: Facts): string[] {
  const problems: string[] = [];
  try { buildQuote(picks, { deadlineDays: null }); } catch (e) { problems.push(e instanceof BadQuote ? e.message : 'The quote could not be worked out.'); }
  const count = (id: string) => picks.find(p => p.id === id)?.quantity ?? 0;
  if (facts.pages !== null && !count('shop_base') && (count('site_onepage') || count('site_base'))) {
    const quoted = count('site_onepage') ? 1 : PAGES_INCLUDED + count('site_page');
    const right = facts.pages === 1 ? quoted === 1 : quoted === Math.max(PAGES_INCLUDED, facts.pages);
    if (!right) problems.push(`The customer asked for ${facts.pages} page${facts.pages === 1 ? '' : 's'}, but the quote covers ${quoted}.`);
  }
  if (facts.products !== null && count('shop_base')) {
    const blocks = Math.max(0, Math.ceil((facts.products - PRODUCTS_INCLUDED) / PRODUCT_BLOCK));
    if (blocks !== count('shop_products')) problems.push(`${facts.products} products need ${blocks} extra product block${blocks === 1 ? '' : 's'}, but the quote has ${count('shop_products')}.`);
  }
  return problems;
}

export const rupees = (n: number) => '₹' + new Intl.NumberFormat('en-IN').format(n);
