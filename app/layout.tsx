import '@fontsource-variable/familjen-grotesk/index.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/700.css';
import './style.css';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { business } from '../src/pricelist.ts';

export const metadata: Metadata = { title: { default: 'Night Shift', template: '%s · Night Shift' }, description: 'Four AI workers turn a customer enquiry into a checked quote. A person approves it before it is sent.' };
export const viewport: Viewport = { themeColor: '#b9cdd0' };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>
    <header className="top"><Link href="/" className="brand">Night Shift</Link><nav><Link href="/">New enquiry</Link><Link href="/office">Office</Link></nav></header>
    <main>{children}</main>
    <footer>{business.note} It takes no payments and does no real work. <Link href="/privacy">Privacy</Link></footer>
  </body></html>;
}
