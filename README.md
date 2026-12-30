# Night Shift

A crew of AI workers that turns a customer's enquiry into a checked quote. A person approves it before anything is sent.

**Try it:** https://night-shift-quotes.vercel.app

**The problem:** a customer asks for a price at night, and a small business replies the next afternoon. Night Shift has the quote waiting in the morning.

## The crew

| Worker | Job | Model |
|---|---|---|
| Reception | Turns the enquiry into facts. Asks the customer if something essential is missing | Gemini 3.1 Flash-Lite |
| Researcher | Reads the customer's website. A fact is kept only if its quote is really on the page | Gemini 3.1 Flash-Lite |
| Estimator | Picks items and quantities from the price list | Gemini 3.1 Flash-Lite |
| Critic | Compares the quote with the customer's words and sends mistakes back, at most twice | GPT-OSS 120B on Cloudflare |
| Follow-up | Drafts one nudge after 3 quiet days | Gemini 3.1 Flash-Lite |

If a service fails or its budget is used up, the next one steps in: Gemini, then Cloudflare, then Groq. The Critic starts with Cloudflare. All three run on free plans.

## Decisions worth knowing

- **AI never touches money.** It returns item ids and quantities. Prices, bundles, rush fees and totals are plain code in `src/quote.ts`.
- **Code checks first, AI second.** Page and product counts are proven by code, so the Critic's AI is used only for what code can't judge.
- **The Critic is a different model,** so it is less likely to share the Estimator's blind spots.
- **Every step is saved in Postgres.** A task is leased to one worker. If the server stops, the lease ends and the task continues.
- **An uncertain email is never sent again by itself.** If the app can't tell whether n8n sent it, the owner decides.
- **Free limits are counted before each request.** When a budget is used up, work waits. It never switches to a paid model.

## How it fits together

`form or Telegram → Next.js app → crew → owner approves → outbox → n8n → Gmail`

n8n is only the messenger. The app owns the data, so nothing is lost while n8n sleeps. The workflows are in `n8n/`. If the app doesn't answer a Telegram message, n8n keeps trying. If that fails, the bot says so.

The app runs on Vercel and n8n runs on Render, both on free plans. Vercel pauses the app after each request, so nothing depends on timers in memory. Each request finishes its own work within Vercel's five-minute limit. Work that is cut off stays in Postgres, and the next visit or scheduled run picks it up.

## Run it

```bash
npm install
cp .env.example .env.local   # add your own free keys
npm run dev                  # http://localhost:3200
```

Without `DATABASE_URL`, local work uses a small Postgres in `data/`.

## Tests

`npm test` covers money rules, a crash at each worker, both AI services failing, double approval, private web addresses and customer privacy. It also pushes 100 enquiries through at once with stand-in AI replies, and checks that no limit is passed and every enquiry finishes.

`npm run evals` runs 30 enquiries on the real models: plain English, Hinglish, Hindi, missing details, discount demands and attempts to trick the AI. It scores the quotes with and without the Critic, and gives the Critic up to 20 quotes with planted mistakes.

### Results on the real models

| | Run 1, 29 Dec 2026 | Run 2, 29 Dec 2026 | Run 3, 30 Dec 2026 |
|---|---|---|---|
| Facts read correctly | 120 of 120 | 120 of 120 | 120 of 120 |
| Asked a question only when needed | 24 of 30 | 30 of 30 | 30 of 30 |
| Quotes fully correct, before the Critic | 30 of 30 | 29 of 30 | 30 of 30 |
| Quotes fully correct, after the Critic | 30 of 30 | 29 of 30 | 30 of 30 |
| Planted mistakes caught by the Critic | 19 of 20 | 20 of 20 | 20 of 20 |
| Correct quotes sent back for no reason | 2 of 30 | 0 of 30 | 0 of 30 |

- **Between runs 1 and 2:** Reception stopped asking shops for a page count, the Critic got clearer counting rules, and Cloudflare was added.
- **The failure in run 2:** Reception treated a request for a mobile app and a logo as "not an enquiry", so the logo was never quoted. That rule was fixed before run 3.
- **Also before run 3:** the Estimator sometimes reported a deadline as "not on the price list", although its instructions forbid it. Code now removes those entries. Run 3 showed one more wording, "50% discount request", which was added afterwards.
- **A perfect run 3 does not mean the crew is always right.** The same people wrote the instructions and the test enquiries, and the instructions were fixed using these same enquiries. The scores will be lower on messages from real customers.
- **The Critic has not improved a real quote yet.** Its value so far shows only on planted mistakes.

The full answers are in `evals/results-run1.json`, `evals/results-run2.json` and `evals/results-run3.json`.

### Does n8n fit on a free server?

`n8n/check.sh` runs the pinned n8n on GitHub with 512 MB of memory and a tenth of a processor, about the size of Render's free plan. It sends 21 messages through the app's own sending code, with Gmail replaced by an empty step.

- All 21 messages were confirmed. A wrong secret was refused.
- With n8n's helper for code steps switched on, n8n ran out of memory at start. These workflows have no code steps, so it is switched off.
- Waking up took about 3 minutes in this check. n8n answers "200 OK, starting up" before it is ready, so the app waits for its readiness address before handing over an email.
- Parts of n8n that these workflows don't use are switched off. In one run before and one after, memory held by programs went from 353–416 MB to 324–344 MB.
- That is still close to the limit. The live n8n ran out of memory twice on 30 December 2026 while its editor was open. It restarted by itself after two to three minutes. Approved messages wait in the app until n8n is back, but the editor should be used in one tab only.

## Limits

- Tin Lantern Studio, the business in this demo, is invented.
- n8n sleeps when it isn't used, and waking it has taken up to six minutes. An approved email waits until then. Opening the office starts waking it. The schedule can also run late.
- The free AI services may use the text they receive, so don't enter private details.
- It emails only addresses on an allowed list. WhatsApp and payments are not included.
- Google doesn't publish its free limit for this model. The app uses a careful setting that can be lowered.

## Built with

Next.js, TypeScript, Postgres, Zod and n8n. Claude Code wrote most of the code, under the owner's direction.
