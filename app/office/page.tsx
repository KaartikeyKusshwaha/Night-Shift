import type { Metadata } from 'next';
import { Office } from '../../components/office.tsx';
export const metadata: Metadata = { title: 'Office', robots: { index: false } };
export default function Page() { return <Office />; }
