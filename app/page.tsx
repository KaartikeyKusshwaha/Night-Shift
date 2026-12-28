import { EnquiryForm } from '../components/enquiry-form.tsx';
import { Desks } from '../components/shared.tsx';

export default function Home() {
  return <><section className="intro"><h1>Send an enquiry and watch the crew price it.</h1>
    <p>Four AI workers read it, look things up, build a quote and check each other. A person approves the quote before anything is sent.</p><Desks /></section><EnquiryForm /></>;
}
