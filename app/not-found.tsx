import Link from 'next/link';
export default function NotFound() { return <section className="docket narrow"><h1>Nothing here</h1><p>This link does not match an enquiry. Check that you copied all of it.</p><Link href="/">Send a new enquiry</Link></section>; }
