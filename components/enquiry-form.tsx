'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from './shared.tsx';

const samples = [
  ['Clinic website', 'Hi, I run a small dental clinic in Lucknow. I need a website with 5 pages: home, about, treatments, doctors and contact. Patients should be able to book a slot online. We also need a new logo.'],
  ['Shop, in Hinglish', 'Hello ji, mujhe apni saree shop ke liye online store chahiye, lagbhag 45 products hain. Google par bhi aana chahiye. Thoda discount mil sakta hai kya? 10% off?'],
  ['Missing details', 'I need a website for my cafe, and 6 posters for our opening. How much will it cost?'],
] as const;

export function EnquiryForm() {
  const router = useRouter(), [message, setMessage] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const { id } = await api<{ id: string }>('/api/enquiries', Object.fromEntries(new FormData(event.currentTarget)));
      router.push('/e/' + id);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <form className="docket" onSubmit={send}>
    <h2>Enquiry</h2>
    <label htmlFor="message">What do you need?</label>
    <textarea id="message" name="message" rows={7} required minLength={10} maxLength={1500} value={message} onChange={e => setMessage(e.target.value)} aria-describedby="privacy" />
    <div className="samples"><span>Try one:</span>{samples.map(([label, text]) => <button type="button" key={label} onClick={() => setMessage(text)}>{label}</button>)}</div>
    <div className="pair"><div><label htmlFor="name">Your name</label><input id="name" name="name" required maxLength={80} autoComplete="name" /></div>
      <div><label htmlFor="website">Current website <em>optional</em></label><input id="website" name="website" maxLength={300} inputMode="url" placeholder="example.com" /></div></div>
    <label htmlFor="email">Email <em>optional</em></label><input id="email" name="email" type="email" maxLength={200} autoComplete="email" aria-describedby="email-note" />
    <p className="hint" id="email-note">You can follow everything on the next page. This demo emails approved test addresses only.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="main" disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</button>
    <p className="hint" id="privacy">Your enquiry is read by free AI services from Google, Cloudflare and Groq, and Google may use it to improve its products. Leave out private details.</p>
  </form>;
}
