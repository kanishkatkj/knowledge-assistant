# Knowledge assistant

My notes and PDFs are all over the place, and finding that one thing I read last week takes forever. I'm building this to keep everything in one spot and ask it questions.

You write notes and upload PDFs, then search them in your own words or ask a question. Answers come only from what you saved, and every one links to the page it used. If the answer isn't in there, it says so. You can also ask for the key takeaways from "the book I added last week".

Next I want it to compare sources, like noticing when a book and my class notes disagree. That's the part I most want to get right.

The full roadmap is in [PLAN.md](PLAN.md), and the reasons behind my choices are in [DECISIONS.md](DECISIONS.md).

## Running it

You'll need Node 24 or newer. There's no database to set up, since a small Postgres runs inside the app.

```
npm install
npm run dev
```

Then open http://localhost:5173. Everything you add is saved in the `data` folder on your own machine.

The first time you add something, it downloads the search model (about 120 MB). After that, search works offline.

### Turning on answers

Asking questions needs an AI model. I use Qwen3 4B, which is free and runs on my own computer, so nothing I save gets sent anywhere. Download [Qwen3-4B-Q4_K_M.gguf](https://huggingface.co/Qwen/Qwen3-4B-GGUF/blob/main/Qwen3-4B-Q4_K_M.gguf) (2.5 GB), put it in `data/models` and restart. Without it, everything except the Ask page still works.

You'll want a graphics card with about 6 GB of memory. It also runs without one, but an answer can take a minute. On Windows, keep the project in a short path like `C:\projects`, because the graphics card files won't load from a very long one.

To run the tests: `npm test`. To check types: `npm run typecheck`.

## How good is the search?

I test it with 50 questions about Git's own manual, where I know which page has the answer. `npm run eval` runs it.

| | Right page in the top 5 |
|---|---|
| Matching words only | 29 of 50 |
| Matching meaning only | 30 of 50 |
| Both together | **33 of 50** |

It's reliable for exact names and options (15 of 15). It struggles more when a question avoids the manual's own words (18 of 35), and that's what I want to fix next.

## How good are the answers?

Same 50 questions, plus 15 that the manual can't answer. `npm run eval:answers` runs it.

| | |
|---|---|
| Answered, with a page to check | 49 of 50 |
| Pointed to the page I expected | 26 of 50 |
| Admitted it when the answer wasn't there | 14 of 15 |

So it knows when to say "I don't know", but it's right about the page only half the time on these deliberately awkward questions. Some of the other pages are fine too, and some answers are just wrong. That's why every answer has a link: check it when it matters.

An answer takes about 2 seconds on an RTX 4060 laptop, after half a minute to load the model.

## What doesn't work yet

Scanned PDFs don't work yet, because there's no text in them to read.

## Built with

React and Vite on the front, Node and Express on the back, Postgres for data, TypeScript everywhere.

## Where things are

- `server/src/auth.ts`: signing up, logging in, logging out
- `server/src/sources.ts`: notes and PDFs
- `server/src/extract.ts`, `chunk.ts`, `embed.ts`: turning a PDF into searchable passages
- `server/src/indexer.ts`: doing that in the background
- `server/src/search.ts`: the search itself
- `server/src/answer.ts`: working out what a question needs, then writing the answer
- `server/src/ask.ts`: conversations, and sending the answer as it's written
- `server/src/llm.ts`: the AI model, kept separate so it can be swapped
- `server/eval`: the accuracy tests
- `server/src/db.ts`: the database connection
- `server/src/storage.ts`: where PDF files go
- `server/migrations`: the tables
- `web/src`: the React app

## Putting it online

The API and the website run as one service. Build with `npm ci --include=dev && npm run build`, start with `npm start`, and set these:

- `NODE_ENV` to `production`
- `DATABASE_URL` for a hosted Postgres database
- `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` for file storage, plus `S3_ENDPOINT` if it isn't Amazon's

Answers won't work online yet. The model needs a graphics card, so the online version will need a hosted model instead. `ASK_DAILY_LIMIT` sets how many questions each person can ask per day (200 if you leave it out).

Most hosts set `PORT` for you. The database needs the pgvector extension. The search model also needs memory, so the smallest free servers may not be enough.
