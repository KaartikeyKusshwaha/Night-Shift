import { rupees, type Quote } from '../src/quote.ts';

export const crew = [
  { stage: 'reception', name: 'Reception', job: 'Reads the enquiry' }, { stage: 'researcher', name: 'Researcher', job: 'Looks at the website' },
  { stage: 'estimator', name: 'Estimator', job: 'Picks from the price list' }, { stage: 'critic', name: 'Critic', job: 'Looks for mistakes' },
] as const;
export const workerName: Record<string, string> = { ...Object.fromEntries(crew.map(c => [c.stage, c.name])), followup: 'Follow-up', owner: 'Owner', customer: 'Customer' };
export const time = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export const dayTime = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** One desk lamp for each worker. The lit lamp is the one working now. */
export function Desks({ active, done = [], skipped = [] }: { active?: string; done?: string[]; skipped?: string[] }) {
  return <ol className="desks" aria-label="The crew">{crew.map(c => {
    const state = active === c.stage ? 'on' : skipped.includes(c.stage) ? 'skipped' : done.includes(c.stage) ? 'done' : 'off';
    const label = { on: 'Working now', done: 'Done', skipped: 'Not needed', off: c.job }[state];
    return <li key={c.stage} className={state}>
      <svg viewBox="0 0 96 84" aria-hidden="true"><path className="light" d="M30 34 8 84h62L52 34z" /><path className="arm" d="M80 84V44L58 20" /><path className="shade" d="M34 12h22l6 24H26z" /></svg>
      <strong>{c.name}</strong><span>{label}</span></li>;
  })}</ol>;
}

export function QuoteTable({ quote }: { quote: Quote }) {
  return <table className="quote"><thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Amount</th></tr></thead>
    <tbody>{quote.lines.map(l => <tr key={l.id}><td>{l.name}<small>{rupees(l.price)} per {l.unit}</small></td><td>{l.quantity}</td><td>{rupees(l.amount)}</td></tr>)}
      {quote.bundle > 0 && <tr><td colSpan={2}>Bundle saving</td><td>−{rupees(quote.bundle)}</td></tr>}
      {quote.rush > 0 && <tr><td colSpan={2}>Rush work, 7 days or less</td><td>{rupees(quote.rush)}</td></tr>}
      {quote.discount > 0 && <tr><td colSpan={2}>Discount</td><td>−{rupees(quote.discount)}</td></tr>}</tbody>
    <tfoot><tr><th scope="row" colSpan={2}>Total</th><td>{rupees(quote.total)}</td></tr></tfoot></table>;
}

export async function api<T>(url: string, input?: unknown, method = input === undefined ? 'GET' : 'POST'): Promise<T> {
  let response: Response;
  try { response = await fetch(url, { method, headers: input === undefined ? {} : { 'Content-Type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input) }); } catch { throw new Error('No connection. Check your internet and try again.'); }
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Please try again.'), { status: response.status });
  return data;
}
