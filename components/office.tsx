'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { OfficeData } from '../app/api/office/route.ts';
import { items, rules } from '../src/pricelist.ts';
import { BadQuote, buildQuote, type Pick } from '../src/quote.ts';
import { api, dayTime, QuoteTable, workerName } from './shared.tsx';

type Item = OfficeData['enquiries'][number];
const label = (e: Item) => ({ queued: `With ${workerName[e.stage] ?? 'the crew'}`, waiting: 'Waiting for AI', needs_customer: 'Waiting for customer', ready: e.flags.length ? 'Look closely' : 'Ready to approve', approved: e.followUp === 'draft' ? 'Follow-up to check' : 'Approved', rejected: 'Closed', accepted: 'Accepted', declined: 'Declined' })[e.status];
const urgent = (e: Item) => e.status === 'ready' ? (e.flags.length ? 2 : 1) : e.followUp === 'draft' && e.status === 'approved' ? 1 : 0;
const mailLabel: Record<string, string> = { pending: 'Waiting to send', sending: 'Sending', sent: 'Sent', held: 'Held back', unsure: 'Not sure it was sent', failed: 'Could not be sent' };

export function Office() {
  const [data, setData] = useState<OfficeData | null>(null), [signedOut, setSignedOut] = useState(false), [error, setError] = useState(''), [chosen, setChosen] = useState<string>(), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api<OfficeData>('/api/office')); setSignedOut(false); setError(''); } catch (e) { if ((e as { status?: number }).status === 401) { setSignedOut(true); setData(null); } else setError((e as Error).message); }
  }, []);
  useEffect(() => { const first = setTimeout(() => void load(), 0), t = setInterval(() => { if (!document.hidden && !signedOut) void load(); }, 5000); return () => { clearTimeout(first); clearInterval(t); }; }, [load, signedOut]);
  async function act(input: object) {
    setBusy(true); setError('');
    try { setData(await api<OfficeData>('/api/office', input)); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try { await api('/api/office/login', { password: new FormData(event.currentTarget).get('password') }); await load(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  if (signedOut) return <form className="docket narrow" onSubmit={login}><h1>Office</h1><p>Only the owner can approve quotes.</p><label htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" />{error && <p className="error" role="alert">{error}</p>}<button className="main" disabled={busy}>Sign in</button></form>;
  if (!data) return <p role="status">{error || 'Opening the office…'}</p>;

  const list = [...data.enquiries].sort((a, b) => urgent(b) - urgent(a) || b.createdAt.localeCompare(a.createdAt));
  const open = list.find(e => e.id === chosen) ?? list[0], ready = list.filter(e => urgent(e)).length;
  return <div className="office"><div className="officehead"><h1>{ready ? `${ready} need${ready === 1 ? 's' : ''} you` : 'Nothing needs you'}</h1><button onClick={() => void api('/api/office/login', undefined, 'DELETE').then(() => { setSignedOut(true); setData(null); })}>Sign out</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {open ? <div className="split">
      <ul className="tray">{list.map(e => <li key={e.id}><button aria-pressed={e.id === open.id} className={'slip u' + urgent(e)} onClick={() => setChosen(e.id)}><strong>{e.name}</strong><span>{label(e)}</span><small>{e.brief?.summary ?? e.message.slice(0, 90)}</small></button></li>)}</ul>
      <Detail key={open.id + open.status + open.followUp} e={open} act={act} busy={busy} /></div>
      : <p>No enquiries yet. New ones appear here by themselves.</p>}
    <section className="ledger"><h2>Free limits today</h2><table><thead><tr><th scope="col">Service</th><th scope="col">Live</th><th scope="col">Tests</th><th scope="col">State</th></tr></thead><tbody>{data.usage.map(u => <tr key={u.provider}><td>{u.model}</td><td>{u.live.used} of {u.live.cap}</td><td>{u.eval.used} of {u.eval.cap}</td><td>{!u.ready ? 'No key yet' : u.pausedUntil ? 'Paused until ' + dayTime(u.pausedUntil) : 'Ready'}</td></tr>)}</tbody></table>
      <h2>Messages</h2>{!data.n8n && <p className="hint">n8n is not connected yet, so messages wait here.</p>}
      {data.messages.length ? <table><thead><tr><th scope="col">Message</th><th scope="col">State</th><th scope="col">Updated</th></tr></thead><tbody>{data.messages.map(m => <tr key={m.id}><td>{m.kind === 'telegram' ? 'Morning summary' : (m.dedupe.startsWith('nudge') ? 'Follow-up to ' : 'Quote to ') + (list.find(e => e.id === m.enquiry)?.name ?? 'customer')}</td>
        <td>{mailLabel[m.status]}{m.status === 'held' && !m.error && <small>The address is not on the allowed list.</small>}{m.error && <small>{m.error}</small>}{['unsure', 'failed'].includes(m.status) && <span className="actions"><button disabled={busy} onClick={() => void act({ id: m.id, action: 'resend' })}>Send again</button><button disabled={busy} onClick={() => void act({ id: m.id, action: 'delivered' })}>It arrived</button></span>}</td><td>{dayTime(m.updated_at)}</td></tr>)}</tbody></table> : <p>No messages yet.</p>}</section></div>;
}

function Detail({ e, act, busy }: { e: Item; act: (input: object) => Promise<void>; busy: boolean }) {
  const [picks, setPicks] = useState<Pick[]>(e.picks), [discount, setDiscount] = useState(0), [note, setNote] = useState('');
  let quote = e.quote, problem = '';
  if (e.status === 'ready') try { quote = buildQuote(picks, { deadlineDays: e.brief?.deadlineDays ?? null, discountPercent: discount }); } catch (x) { quote = null; problem = x instanceof BadQuote ? x.message : 'The quote could not be worked out.'; }
  return <article className="docket"><h2>{e.name}</h2><p className="hint">{dayTime(e.createdAt)} IST{e.email ? ' · ' + e.email : ' · no email'}{e.rounds > 0 && ` · corrected ${e.rounds} time${e.rounds === 1 ? '' : 's'}`} · <a href={'/e/' + e.id}>Customer page</a></p>
    <p className="ask">“{e.message}”</p>
    {e.flags.length > 0 && <ul className="flags">{e.flags.map(f => <li key={f}>{f}</li>)}</ul>}
    {e.status === 'ready' && <fieldset className="edit"><legend>Change the quote</legend>{picks.map(p => <div className="qty" key={p.id}><label htmlFor={'q-' + p.id}>{items.find(i => i.id === p.id)?.name ?? p.id}</label><input id={'q-' + p.id} type="number" min={1} max={items.find(i => i.id === p.id)?.max} value={p.quantity || ''} onChange={x => setPicks(picks.map(o => o.id === p.id ? { ...o, quantity: Number(x.target.value) } : o))} /><button type="button" onClick={() => setPicks(picks.filter(o => o.id !== p.id))} aria-label={'Remove ' + (items.find(i => i.id === p.id)?.name ?? p.id)}>Remove</button></div>)}
      <label htmlFor="add">Add an item</label><select id="add" value="" onChange={x => setPicks([...picks, { id: x.target.value, quantity: 1 }])}><option value="" disabled>Choose…</option>{items.filter(i => !picks.some(p => p.id === i.id)).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
      <div className="pair"><div><label htmlFor="discount">Discount %</label><input id="discount" type="number" min={0} max={rules.maxOwnerDiscount} value={discount} onChange={x => setDiscount(Number(x.target.value))} /></div><div><label htmlFor="note">Note to customer <em>optional</em></label><input id="note" maxLength={600} value={note} onChange={x => setNote(x.target.value)} /></div></div></fieldset>}
    {problem && <p className="error" role="alert">{problem}</p>}
    {quote && <QuoteTable quote={quote} />}
    {e.status === 'ready' && <div className="actions"><button className="main" disabled={busy || !quote} onClick={() => void act({ id: e.id, action: 'approve', picks, discountPercent: discount, note })}>Approve quote</button><button disabled={busy} onClick={() => void act({ id: e.id, action: 'reject' })}>Close without a quote</button></div>}
    {e.status === 'approved' && e.followUp === 'draft' && <><h3>Follow-up draft</h3><p className="ask">{e.followUpText}</p><div className="actions"><button className="main" disabled={busy} onClick={() => void act({ id: e.id, action: 'nudge' })}>Approve follow-up</button><button disabled={busy} onClick={() => void act({ id: e.id, action: 'skip-nudge' })}>Skip it</button></div></>}
  </article>;
}
