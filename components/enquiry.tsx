'use client';
import { useEffect, useState, type FormEvent } from 'react';
import type { CustomerView } from '../src/service.ts';
import { api, crew, dayTime, Desks, QuoteTable, time, workerName } from './shared.tsx';

function headline(v: CustomerView) {
  switch (v.status) {
    case 'queued': return `${workerName[v.stage] ?? 'The crew'} is on it`;
    case 'waiting': return 'Waiting for a free AI request';
    case 'needs_customer': return 'Reception has a question';
    case 'ready': return v.quote ? 'Quote drafted, waiting for approval' : 'The owner will look at this one';
    case 'approved': return 'Your quote is approved';
    case 'accepted': return 'You accepted this quote';
    case 'declined': return 'You said no to this quote';
    case 'rejected': return 'We can’t quote for this one';
  }
}

export function Enquiry({ first }: { first: CustomerView }) {
  const [v, setView] = useState(first), [error, setError] = useState(''), [offline, setOffline] = useState(false), [busy, setBusy] = useState(false);
  const live = ['queued', 'waiting'].includes(v.status), watching = live || v.status === 'ready';
  useEffect(() => {
    if (!watching) return;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!document.hidden) try { const next = await api<CustomerView>('/api/enquiries/' + first.id); if (!stopped) { setView(next); setOffline(false); } } catch { if (!stopped) setOffline(true); }
      if (!stopped) timer = setTimeout(look, live ? 1500 : 10_000);
    };
    timer = setTimeout(look, 1000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [watching, live, first.id]);

  async function send(input: object) {
    setBusy(true); setError('');
    try { setView(await api<CustomerView>('/api/enquiries/' + v.id, input)); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const reached = crew.findIndex(c => c.stage === v.stage), done = v.stage === 'done' ? crew.map(c => c.stage as string) : crew.slice(0, Math.max(0, reached)).map(c => c.stage);
  const started = v.events.some(e => ['estimator', 'critic'].includes(e.worker)) || v.stage === 'estimator' || v.stage === 'done';

  return <div className="job">
    <section className="intro"><h1 aria-live="polite">{headline(v)}</h1>
      {v.status === 'waiting' && v.waitUntil && <p>The crew uses free AI services, which limit how fast it can work. Next try: {dayTime(v.waitUntil)} IST. Nothing is lost, and you can close this page.</p>}
      {offline && <p className="error">Can’t reach the server. Trying again.</p>}
      <Desks active={v.status === 'queued' ? v.stage : undefined} done={done} skipped={started && !v.website ? ['researcher'] : []} /></section>
    <div className="columns">
      <section className="docket"><h2>What happened</h2><p className="ask">“{v.message}”</p>
        {v.events.length ? <ol className="log">{v.events.map(e => <li key={e.id} className={e.kind}><span className="who">{workerName[e.worker] ?? e.worker}</span><time dateTime={e.at}>{time(e.at)}</time><p>{e.text}</p></li>)}</ol> : <p>The enquiry is on the desk.</p>}
        {v.question && <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void send({ answer: new FormData(e.currentTarget).get('answer') }); }}>
          <label htmlFor="answer">Your answer</label><input id="answer" name="answer" required maxLength={500} autoComplete="off" /><button className="main" disabled={busy}>Send answer</button></form>}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      <section className="docket"><h2>{v.status === 'ready' || live ? 'Draft quote' : 'Quote'}</h2>
        {v.quote && v.status !== 'rejected' ? <><QuoteTable quote={v.quote} />
          {v.notCovered.length > 0 && <p>Not included: {v.notCovered.join('; ')}.</p>}
          {v.note && <p className="ask">{v.note}</p>}
          {v.status === 'ready' && <p className="hint">The owner can still change this before approving it.</p>}
          {v.status === 'approved' && <div className="actions"><button className="main" disabled={busy} onClick={() => void send({ choice: 'accepted' })}>Accept quote</button><button disabled={busy} onClick={() => void send({ choice: 'declined' })}>No, thanks</button></div>}
        </> : <p>{v.status === 'rejected' ? 'The owner closed this enquiry without a quote.' : live || v.status === 'needs_customer' ? 'The items and total will appear here.' : 'There is no quote yet.'}</p>}
        {v.siteFacts.length > 0 && <><h3>From your website</h3><ul className="facts">{v.siteFacts.map(f => <li key={f.quote}>{f.fact}<q>{f.quote}</q></li>)}</ul></>}
      </section>
    </div></div>;
}
