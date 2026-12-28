// Only for checking the screens before real keys exist. Load it with NODE_OPTIONS=--import. The app never uses it.
const real = globalThis.fetch, pause = ms => new Promise(r => setTimeout(r, ms));

globalThis.fetch = async (url, init) => {
  const groq = String(url).includes('api.groq.com');
  if (!groq && !String(url).includes('generativelanguage')) return real(url, init);
  await pause(1800);
  const b = JSON.parse(init.body), system = groq ? b.messages[0].content : b.systemInstruction.parts[0].text, input = JSON.parse(groq ? b.messages[1].content : b.contents[0].parts[0].text);
  const text = JSON.stringify(input).toLowerCase(), clinic = text.includes('clinic'), saree = text.includes('saree'), answered = input.answers?.length;
  let out = { problems: [] };
  if (/receptionist/.test(system)) out = clinic ? { isEnquiry: true, summary: 'A dental clinic wants a 5-page website with online booking and a new logo.', wants: ['5-page website', 'online booking', 'logo'], pages: 5, products: null, deadlineDays: null, discountPercent: null, question: null }
    : saree ? { isEnquiry: true, summary: 'A saree shop wants an online store for about 45 products, plus search setup.', wants: ['online shop, 45 products', 'search setup'], pages: null, products: 45, deadlineDays: null, discountPercent: 10, question: null }
    : { isEnquiry: true, summary: 'A cafe wants a website and 6 posters.', wants: ['website', '6 posters'], pages: answered ? 4 : null, products: null, deadlineDays: null, discountPercent: null, question: answered ? null : 'How many pages should the website have?' };
  else if (/estimator/.test(system)) { const fix = input.problemsToFix.length; out = clinic ? { items: [{ id: 'site_base', quantity: 1 }, { id: 'site_page', quantity: fix ? 2 : 5 }, { id: 'booking', quantity: 1 }, { id: 'logo', quantity: 1 }], notCovered: [] } : saree ? { items: [{ id: 'shop_base', quantity: 1 }, { id: 'shop_products', quantity: 3 }, { id: 'seo', quantity: 1 }], notCovered: [] } : { items: [{ id: 'site_base', quantity: 1 }, { id: 'site_page', quantity: 1 }, { id: 'poster', quantity: 6 }], notCovered: [] }; }
  else if (/researcher/.test(system)) out = { facts: [] };
  const answer = JSON.stringify(out);
  return Response.json(groq ? { choices: [{ message: { content: answer } }] } : { candidates: [{ content: { parts: [{ text: answer }] } }] });
};
