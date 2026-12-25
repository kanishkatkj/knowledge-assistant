# Knowledge assistant

My notes and PDFs are all over the place, and finding that one thing I read last week takes forever. I'm building this to keep everything in one spot and, eventually, to ask it questions.

Right now it's a private library: you make an account, write notes, upload PDFs and read them in the browser. Search comes next, then answers that point to the exact page. The part I most want to get right is comparing sources, like noticing when a book and my class notes disagree.

The full roadmap is in [PLAN.md](PLAN.md), and the reasons behind my choices are in [DECISIONS.md](DECISIONS.md).

## Running it

You'll need Node 24 or newer. There's no database to set up, since a small Postgres runs inside the app.

```
npm install
npm run dev
```

Then open http://localhost:5173. Everything you add is saved in the `data` folder on your own machine.

To run the tests: `npm test`. To check types: `npm run typecheck`.

## Built with

React and Vite on the front, Node and Express on the back, Postgres for data, TypeScript everywhere.

## Where things are

- `server/src/auth.ts`: signing up, logging in, logging out
- `server/src/sources.ts`: notes and PDFs
- `server/src/db.ts`: the database connection
- `server/src/storage.ts`: where PDF files go
- `server/migrations`: the tables
- `web/src`: the React app

## Putting it online

The API and the website run as one service. Build with `npm ci --include=dev && npm run build`, start with `npm start`, and set these:

- `NODE_ENV` to `production`
- `DATABASE_URL` for a hosted Postgres database
- `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` for file storage, plus `S3_ENDPOINT` if it isn't Amazon's

Most hosts set `PORT` for you.
