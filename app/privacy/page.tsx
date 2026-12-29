import type { Metadata } from 'next';
import { business } from '../../src/pricelist.ts';

export const metadata: Metadata = { title: 'Privacy' };
export default function Privacy() {
  return <article className="docket reading">
    <h1>Privacy</h1>
    <p>Night Shift is a student project. {business.note}</p>
    <h2>What is stored</h2>
    <p>Your name, your enquiry, and your email and website if you give them. The quote, your answers and a log of what the crew did are stored with them. Your internet address is turned into a code that is used only to limit how many requests one visitor can make.</p>
    <h2>Who can see it</h2>
    <p>The owner of this site, and anyone who has the private link to your enquiry. The link does not show your email address.</p>
    <h2>Services that handle it</h2>
    <ul>
      <li>Google Gemini, Cloudflare and Groq read the words of your enquiry, your answers and the text of your website. Your name and email address are not sent to them unless you write them in the enquiry. Google may use the text to improve its products.</li>
      <li>Render runs the site, and Neon stores the database.</li>
      <li>n8n, run by the owner on Render, passes approved messages to Gmail and Telegram.</li>
    </ul>
    <h2>Gmail</h2>
    <p>The owner connects their own Gmail account so that approved quotes can be emailed. Night Shift asks only for permission to send. It cannot read, change or delete any email, and visitors are never asked to connect a Google account.</p>
    <h2>Cookies and tracking</h2>
    <p>There are no adverts or trackers. One cookie is set, and only when the owner signs in to the office.</p>
    <h2>Deleting your enquiry</h2>
    <p>Enquiries are kept until the owner deletes them. To have yours removed, <a href="https://github.com/KaartikeyKusshwaha/Night-Shift/issues">open an issue on GitHub</a> with the time you sent it. Issues are public, so leave out your private link and personal details.</p>
  </article>;
}
