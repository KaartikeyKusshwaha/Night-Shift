import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Enquiry } from '../../../components/enquiry.tsx';
import { server } from '../../../src/server.ts';
import { customerView, isId } from '../../../src/service.ts';

export const metadata: Metadata = { title: 'Your enquiry', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, view = isId(id) ? await customerView((await server()).db, id) : null;
  if (!view) notFound();
  return <Enquiry first={view} />;
}
