# Night Shift

A crew of AI workers that turns a customer's enquiry into a checked quote. A person approves it before anything is sent.

> **Status:** built and tested on one computer. It is not deployed yet, and the real AI models have not been scored yet.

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

n8n is only the messenger. The app owns the data, so nothing is lost while n8n sleeps. The workflows are in `n8n/`.

## Run it

```bash
npm install
cp .env.example .env.local   # add your own free keys
npm run dev                  # http://localhost:3200
```

Without `DATABASE_URL`, local work uses a small Postgres in `data/`.

## Tests

`npm test` covers money rules, a crash at each worker, both AI services failing, double approval, private web addresses and customer privacy. It also pushes 100 enquiries through at once with stand-in AI replies, and checks that no limit is passed and every enquiry finishes.

`npm run evals` runs 30 enquiries on the real models: plain English, Hinglish, Hindi, missing details, discount demands and attempts to trick the AI. It scores the quotes with and without the Critic, and gives the Critic up to 20 quotes with planted mistakes. **It has not been run yet.** The results will go here, including the failures.

## Limits

- Tin Lantern Studio, the business in this demo, is invented.
- Free servers sleep, so the first visit can take about a minute, and the schedule can run late.
- The free AI services may use the text they receive, so don't enter private details.
- It emails only addresses on an allowed list. WhatsApp and payments are not included.
- Google doesn't publish its free limit for this model. The app uses a careful setting that can be lowered.

## Built with

Next.js, TypeScript, Postgres, Zod and n8n. Claude Code wrote most of the code, under the owner's direction.
