// The invented business. Every price in the app comes from this file and nowhere else.
export const business = {
  name: 'Tin Lantern Studio',
  about: 'a small web and design studio',
  note: 'Tin Lantern Studio is an invented business used to demonstrate Night Shift.',
} as const;

export type Item = {
  id: string; name: string; unit: string; price: number; max: number; covers: string;
  needs?: string; notWith?: string;
};

export const PAGES_INCLUDED = 3;
export const PRODUCTS_INCLUDED = 20;
export const PRODUCT_BLOCK = 10;

export const items: readonly Item[] = [
  { id: 'site_onepage', name: 'One-page website', unit: 'site', price: 9000, max: 1, covers: 'A website that is a single page', notWith: 'site_base' },
  { id: 'site_base', name: 'Website, first 3 pages', unit: 'site', price: 15000, max: 1, covers: 'A website with 2 or more pages. Includes 3 pages and a contact form' },
  { id: 'site_page', name: 'Extra website page', unit: 'page', price: 2000, max: 40, covers: 'Each page after the first 3', needs: 'site_base' },
  { id: 'shop_base', name: 'Online shop, first 20 products', unit: 'shop', price: 28000, max: 1, covers: 'An online shop with cart, checkout and online payments. Includes 20 products and all normal shop pages' },
  { id: 'shop_products', name: '10 extra shop products', unit: 'block', price: 1500, max: 100, covers: 'Each block of 10 products after the first 20', needs: 'shop_base' },
  { id: 'booking', name: 'Booking calendar', unit: 'calendar', price: 6000, max: 1, covers: 'Customers book a time slot or a table online' },
  { id: 'payments', name: 'Online payments', unit: 'setup', price: 4000, max: 1, covers: 'Taking payments on a site that is not an online shop', notWith: 'shop_base' },
  { id: 'hindi_page', name: 'Hindi version of a page', unit: 'page', price: 1000, max: 40, covers: 'A second-language version of one page' },
  { id: 'writing_page', name: 'Writing for one page', unit: 'page', price: 900, max: 40, covers: 'Writing the words for one page' },
  { id: 'seo', name: 'Search setup', unit: 'site', price: 5000, max: 1, covers: 'Helping one site appear on Google (SEO)' },
  { id: 'care_month', name: 'Website care', unit: 'month', price: 1800, max: 24, covers: 'Monthly updates, backups and small changes' },
  { id: 'logo', name: 'Logo with 2 ideas', unit: 'logo', price: 7000, max: 3, covers: 'A new logo or a logo redesign' },
  { id: 'brand_kit', name: 'Brand kit', unit: 'kit', price: 11000, max: 1, covers: 'Colours, fonts and usage rules. Does not include the logo' },
  { id: 'poster', name: 'Poster or social post design', unit: 'design', price: 1200, max: 50, covers: 'One poster, flyer, banner, menu page or social media post' },
  { id: 'automation', name: 'Workflow automation', unit: 'workflow', price: 8000, max: 10, covers: 'Connecting two or more apps so a routine job runs by itself' },
];

export const itemById = new Map(items.map(i => [i.id, i]));

export const rules = {
  rushDays: 7, rushPercent: 20,
  bundleFrom: 50000, bundlePercent: 5,
  maxOwnerDiscount: 40,
} as const;
