# Knowledge assistant

[![Tests](https://github.com/kanishkatkj/knowledge-assistant/actions/workflows/tests.yml/badge.svg)](https://github.com/kanishkatkj/knowledge-assistant/actions/workflows/tests.yml)

My notes and PDFs are all over the place, and finding that one thing I read last week takes forever. I'm building this to keep everything in one spot and ask it questions.

You write notes and upload PDFs, Word files or photos of pages, then search them in your own words or ask a question. Answers come only from what you saved, and every one links to the page it used. If the answer isn't in there, it says so. You can also ask for the key takeaways from "the book I added last week".

It also compares your sources in the background. If your book and your class notes disagree about something, the Compare page shows both sentences side by side, with links to where they came from. That's the part I most wanted to get right.

You can group your files into categories, by hand or with one button. The app can sort everything by subject, or by type like question banks and short notes. If you don't like the result, you can go back to your old arrangement.

You can also ask about the library itself, like "how many PDFs do I have?" or "list my notes".

Earlier conversations are in a sidebar on the Ask page, where you can rename or delete them.

While reading a PDF, you can put sticky notes on its pages, in five colours. Drag them where you want. A list beside the PDF shows all of them, which is handy for revision. Search finds them too, and takes you to the right page.

The Quiz page turns your files into multiple-choice questions or flashcards. Every answer shows the sentence it comes from, with a link to the page. Questions you miss come back, the ones you know come back later and later, and you can see which topics are strong and which need work. You choose how many questions you want, up to 50. Set a time limit and it works like an exam: the clock runs, and you see the answers only at the end.

On the Syllabus page you can upload your course syllabus. The app lists its topics, looks for each one in your notes, and shows what's explained, what's only mentioned, and what's missing. After that you can also ask things like "do I have all the notes for my syllabus?"

The Insights page tells you what to study next. It shows your weak topics and which pages to read again, questions you got wrong where your own sources disagree, syllabus topics your notes don't explain, pages you keep asking about, questions your library couldn't answer, and files you haven't touched in a while.

You can look around without an account. The demo opens a library with sample files that is only yours, and it's deleted after 24 hours or when you leave.

Your account page shows how much space you use. You can also delete your account there, with everything in it.

There is a light and a dark theme. Pull the string of the lamp to switch.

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

If you forget your password on your own computer, ask for a new one on the login page. The link appears in the terminal, because no email service is set up there.

To run the tests: `npm test`. To check types: `npm run typecheck`. GitHub does both on every upload, and builds the website too. The tests use a simple stand-in for the AI, so they don't need the big models.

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

## Can it read scans?

Yes, if they're printed and in English. I turned 128 pages of Git's manual into bad scans (tilted, blurry and speckled) and had the app read them back. `npm run eval:scans` runs it.

| | |
|---|---|
| Words read correctly | 97.9% (worst page 81%) |
| Right page in the top 5, real text | 33 of 50 |
| Right page in the top 5, scans | 33 of 50 |

These scans are made by a script, so a crumpled photocopy will do worse. It takes around 1.6 seconds a page on my laptop, in the background.

## Can it read handwriting?

Yes, if it's in English, reasonably neat and the right way up. This needs one more free model, [GLM-OCR](https://huggingface.co/onnx-community/GLM-OCR-ONNX) (0.65 GB), and a graphics card:

```
npm run get:handwriting
```

Then restart the app. Files that couldn't be read before are tried again by themselves. Only pages the normal reader can't make sense of go to this one, because it takes around 12 seconds a page. It runs on my computer too, so the notes stay private.

I tried it on 14 pages of handwritten maths notes. On the two pages I typed out to compare, it got 93% of the words and numbers. Formulas become plain text, like x = (-b ± √(b^2 - 4ac))/2a.

It does make mistakes, mostly in the maths: a minus that was read as a plus, or a small 2 that went missing. So check the page itself before you trust a formula. Graphs and drawings are skipped.

## Pictures and Word files

A picture (JPEG, PNG, WebP or GIF) becomes a one-page PDF and is read like any other page. If you choose several at once, the app asks if they belong together and can make one file of them, in order. Hidden details like the place a photo was taken are removed.

A Word file (.docx) becomes a note you can edit. Headings, lists, tables and equations are kept as plain text, so a fraction turns into (a+b)/2. Pictures inside it are left out, and the app tells you when that happens.

iPhone photos in the HEIC format and old .doc files aren't supported. The app says what to do instead.

## How good is the sorting?

I made four small student libraries and wrote down where each file belongs. Three were used to improve the instructions for the AI, and the fourth only for checking (`npm run eval:sorting -- --check`):

| Fourth library | Right |
|---|---|
| By type | 13 of 14 |
| By subject | 10 of 14 |

By subject is harder, because the app also has to come up with the names. It once made "Cell Biology" and "Biology" next to each other. So expect to rename or move a few things. It takes about a quarter of a second per file.

## How good is the comparing?

I wrote small made-up libraries with agreements and conflicts hidden in them. I used two to choose the settings. The third I only used for checking (`npm run eval:compare -- --check`):

| Hidden in the third library | Found |
|---|---|
| Conflicts | 6 of 6 |
| Agreements | 5 of 6 |
| Wrong ones shown | 0 |

It isn't always that clean. On one of the other two it also showed 5 that I hadn't planned, and some of those were just wrong. That's why there's a remove button.

I also asked 32 questions like "do my sources agree about X?" in two ways, with the same model. A complete answer has both facts, links to both sources and gets the verdict right.

| | Complete answers |
|---|---|
| Plain search | 25 of 32 |
| Using the comparisons | **29 of 32** |

Better, but it's a small test, and only 12 of those questions are from the third library. The model also words things differently each time, so scores move a little: on those 12, plain search got 9 and then 8, and comparing got 11 and then 12.

## How good are the quiz questions?

A small AI model likes to write questions with two right answers. So the app picks one sentence, the AI writes a question about it, and then the AI has to answer its own question without knowing which choice was meant to be right. It also looks at each choice separately. If anything doesn't add up, the question is thrown away.

I ran it on 30 passages I hadn't used for writing the instructions (`npm run eval:quiz -- --check`) and read every question:

| 30 passages | |
|---|---|
| Gave a question | 26 |
| Marked answer matches the source | 26 of 26 |
| Good question overall | 24 of 26 |

One of the other two had a second choice you could argue for, and one showed a sentence that didn't fully prove the answer. It took about 2.5 seconds per question. These were clean texts, though. Pages full of formulas or exercises give fewer questions. If you find a bad one, there's a button to remove it. And a quiz only knows what your file says, so if your notes are wrong, the quiz is too.

Two files often say the same thing in different words, and that used to give the same question twice. Now a new question is compared with the ones you already have. On question pairs I hadn't used for writing the instructions (`npm run eval:repeats -- --check`), it was right for 11 of 12. It caught all six repeats, and wrongly called one pair a repeat: the mean and the variance of a Poisson distribution, which have the same answer.

## How good is the syllabus check?

I wrote two small syllabuses and paired them with notes that cover some topics and not others, so I knew the right result for each topic. I used one while writing the instructions. The other was only for checking (`npm run eval:syllabus -- --check`):

| Topics judged correctly | Short pages | One long note per file |
|---|---|---|
| Used while writing | 21 of 21 | 21 of 21 |
| Only for checking | 27 of 28 | 27 of 28 |

It read every topic from both. A topic only counts as explained if the app can show the sentence, but that sentence can still be a poor match: it once took advice about estimates as an explanation of Agile. These were short, clean texts, so expect more mistakes with a messy PDF. It also can't tell if your notes on a topic are deep enough. It only tells you there are some.

## What doesn't work yet

Comparing is slow, around 10 seconds per passage on my laptop. So for each source it only reads the 30 passages closest to something in your other sources, and it can miss things in a long book.

Messy handwriting, handwritten pages lying on their side, and scans in other languages than English don't work.

Uploads can be up to 500 MB, or 50 MB for Word files, and PDFs up to 5,000 pages. A long book takes a while before you can search it, around 4 minutes for 500 pages on my laptop.

## Built with

React and Vite on the front, Node and Express on the back, Postgres for data, TypeScript everywhere.

## Where things are

- `server/src/auth.ts`: signing up, logging in, new passwords, deleting an account
- `server/src/space.ts`: the storage limit, and deleting files for good
- `server/src/demo.ts`, `server/samples`: the demo and its sample files
- `server/src/mail.ts`: sending emails
- `server/src/sources.ts`: notes and uploads
- `server/src/pictures.ts`, `docx.ts`: turning pictures into a PDF, and Word files into notes
- `server/src/extract.ts`, `chunk.ts`, `embed.ts`: turning a PDF into searchable passages
- `server/src/ocr.ts`: reading scanned pages
- `server/src/handwriting.ts`, `handwriting-worker.ts`: reading handwritten pages
- `server/src/turns.ts`: keeping the two AI models out of each other's way
- `server/src/math.ts`: formulas as plain text
- `server/src/indexer.ts`: doing that in the background
- `server/src/search.ts`: the search itself
- `server/src/answer.ts`: working out what a question needs, then writing the answer
- `server/src/ask.ts`: conversations, and sending the answer as it's written
- `server/src/compare.ts`: finding where sources agree and disagree
- `server/src/categories.ts`, `organise.ts`: categories, and sorting files into them
- `server/src/questions.ts`, `quizzes.ts`: writing and checking quiz questions, scores and reviews
- `server/src/repeats.ts`: noticing two questions about the same fact
- `server/src/coverage.ts`, `syllabus.ts`: reading a syllabus and looking for its topics in your notes
- `server/src/insights.ts`, `web/src/InsightsPage.tsx`: what to study next
- `web/src/SyllabusPage.tsx`: the syllabus page
- `web/src/QuizzesPage.tsx`, `QuizPage.tsx`: making and taking a quiz
- `server/src/library.ts`: questions about the library itself
- `server/src/stickies.ts`: sticky notes on PDF pages, and searching them
- `web/src/PdfReader.tsx`, `StickyNote.tsx`, `stickies.ts`: the PDF reader and the notes on its pages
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

- `APP_URL`, the address of your site, which goes into the emails
- `SMTP_URL` and `MAIL_FROM` for sending emails about forgotten passwords. Any email service with SMTP works. Without them, everything else still runs

Each person gets 500 MB. Change it with `STORAGE_LIMIT_MB`, where 0 means no limit. On your own computer there is no limit unless you set one. `DEMO=off` turns the demo off.

Answers won't work online yet. The model needs a graphics card, so the online version will need a hosted model instead. `ASK_DAILY_LIMIT` sets how many questions each person can ask per day (200 if you leave it out).

Most hosts set `PORT` for you. The database needs the pgvector extension. The search model also needs memory, so the smallest free servers may not be enough.
