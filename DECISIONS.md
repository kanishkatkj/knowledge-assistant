# Decisions

Why things are the way they are, including what each choice costs.

## Postgres, but nothing to install

On a laptop the app uses PGlite, which is Postgres packed into a library. Online it will use a normal hosted Postgres. The SQL is the same, and every test gets its own clean database. The two could still behave slightly differently, so the hosted one needs its own testing.

## Sessions instead of JWTs

When you log out, your session is deleted and that login stops working right away. A JWT would normally keep working until it expired. The price is one extra database query per request, which is fine at this size.

The browser keeps the session in a cookie that page scripts can't read. The database only has a hash of it, so a leaked database wouldn't let anyone log in.

## Slow password hashing

Passwords go through scrypt, which is slow and uses a lot of memory on purpose. You don't notice it once, but someone trying millions of guesses would. Each password also gets its own random salt, so two people with the same password end up with different hashes.

Login does the same slow work even if the email doesn't exist. Otherwise a quick reply would give away which emails have accounts.

## Keeping people's files apart

Every query for a note or PDF also checks who owns it. If it isn't yours you get "not found" rather than "not allowed", so you can't even tell it exists. There's a test where one user tries to open, edit, download and delete another user's files.

## Checking PDFs

The server looks at the first few bytes of a file, because names and file types are easy to fake. This only shows that it claims to be a PDF, not that it's safe.

## Uploads go through the server

Sending files straight to cloud storage would scale better. Going through the server is simpler and lets it check the file first. At first each upload sat in memory, so the limit was 25 MB, which is too small for a textbook full of pictures.

Now a file goes to disk as it arrives, and it's read back in 1 MB pieces. The pictures are skipped, since only the text matters for search. A 436 MB test book with 3,000 pages uploaded fine, and memory hardly moved while it did. The limit is 500 MB, mostly so nobody fills the disk by accident.

Big books are still slow to prepare. The search model needs about a fifth of a second per passage, so a 500-page book takes roughly 4 minutes in the background.

## Reading scans with Tesseract

A scan is a photo of a page, so there's no text in it to search. Tesseract reads the text out of the picture. It's free, and it runs on the same machine as the app, so pages don't get sent to another company. The AI model I use for answers can't look at pictures.

A page is only read this way if it's mostly picture and has almost no text. That way a book with a few scanned pages works too, and normal PDFs stay fast.

A few things I only found by testing:

- Tesseract can't read a page that's upside down or on its side. Lines of text look like stripes, so the app checks which way they run and turns the page first.
- A page with one word on it took over a minute, because Tesseract studied every speck of dust. Now the empty part is cut off first.
- It "reads" words in photos too. Those come with a low confidence score, so they're thrown away.

It only knows English for now.

## Our own PDF reader

First, PDFs opened in the browser's built-in viewer. It is good, but a page can't put anything on top of it or even ask which page is open. Sticky notes need both. So the app now shows PDFs with PDF.js, the library that Firefox uses. It costs about 720 KB of code, which is only loaded when someone opens a PDF. It still fetches just the parts of the file that are on screen: page 1,500 of a 306 MB book needed 6 MB.

A sticky note's place is saved as a share of the page, like "71% from the left", not in pixels. That way it stays at the same spot at every zoom level and on every screen.

Typing in a note shows at once and is saved half a second later, one save at a time for each note. Otherwise a slow older save could arrive last and bring back old text.

## The lamp

The theme switch is a lamp with a string, because the whole look is a study desk: a bright morning or midnight with warm light. The new theme spreads out from the lamp as a circle. The browser does that with view transitions, so it needs no animation library. Older browsers just switch at once, and so does everyone who has asked their device for less motion.

The first theme is set by a few lines in `index.html`, before anything is drawn. Doing it in React would show a flash of the wrong theme on every visit.

The desk is drawn in code (SVG) instead of being a photo. It can change with the theme, stays sharp on any screen, and weighs almost nothing.

## Sorting changes the library, but can be undone

I could have shown a preview first. But a preview is hard to judge, and you'd want to rename and move things in it anyway. So the app sorts the real library and saves how it looked before. You can fix things, look around, even come back the next day, and then keep it or go back. Nothing changes until the sorting is completely done, so stopping halfway is safe.

Each file has one category. Tags would allow more, but "where did I put that file" is easier to answer with one place.

## Asking the AI for a name, not a number

To pick a category, the AI first got a numbered list and replied with a number. It put a history book under "1. Physics" while "3. History" was right there. Now it replies with the name, and that mistake went away.

Making up subjects had its own problem: file by file, it wanted "DBMS", "Database Systems" and "SQL" as three subjects. So it first notes the topic of every file, and then merges those into a limited number of names.

## Two searches instead of one

Searching by meaning finds a page about load balancing when you ask how to spread traffic. But it's shaky with exact names, like a command option. Matching words is the opposite. So the app runs both and combines them.

Their scores aren't on the same scale, so I only use the order. The higher a passage is in each list, the more points it gets (this is called reciprocal rank fusion).

## Passages stay inside one page

Text is cut into passages of up to about 300 tokens, and each one belongs to a single page. That way a result always has an exact page number. An idea that runs over two pages gets split, which is the downside.

## A small model that runs on the server

The search model is free, works offline and handles Japanese. Nothing you save is sent to another company for search. Bigger models are better, but this one already needs a lot of memory.

## The queue is just a column

Reading a long PDF takes a while, so it happens in the background. Each source has a status in the database: queued, processing, ready or failed. If the server restarts, whatever was unfinished goes back in the queue. This works for one server. With several, I'd need a proper job queue.

If you edit a note while it's being read, the old result is thrown away, so search never ends up showing old text.

## No vector index yet

Search compares your question with every passage you've saved. That's exact, and fast enough for one person's library. An index would be faster with millions of passages but can miss results.

## The AI only sees passages, never the whole library

For a question, the app searches first and gives the model the best passages with numbers on them. The model writes the answer and puts the number after each point. Then the code checks those numbers: ones that don't exist are removed, and an answer with none left isn't shown at all.

That proves an answer points to a real page. It doesn't prove the page says the same thing. Checking that is part of the next step.

## Quiz questions have to survive a check

My first version just asked the AI for a question about a passage. About 4 of the first 14 were bad: two right answers, a question that made no sense, or a quote that proved nothing. Asking more nicely didn't fix that. Checking did. Now the AI answers its own question twice, the second time with only the one sentence to go on, and judges every choice by itself. About a third of the attempts get thrown away, but an attempt only takes a second or two.

The app also picks the sentence, not the AI. When the AI could choose, it kept asking about the same thing.

Topics are made once per file. When each question got its own topic, nearly every question ended up with a different one, and "weak topics" meant nothing.

## When a question comes back

A missed question comes back right away. A right answer moves it further into the future: 1 day, then 3, 7, 16 and 35. It only moves when it was due, because getting it right ten times in one evening isn't the same as still knowing it next week. It's a simple version of what Anki does.

The right answer is only sent to the browser after you answer. Otherwise anyone could find it in the developer tools.

## The same fact is asked once

My notes and my textbook say many of the same things, so a quiz about both asked how a TCP connection starts, twice. The app now finds the closest existing questions by meaning, and the AI decides whether they ask for the same fact. Closeness alone isn't enough: "how many bits does an IPv4 address have" and the same question about IPv6 look almost identical.

If two questions were made from separate files, both are kept, because you might want a quiz about just one of the files. They never end up in the same quiz, though.

The right answer used to land on A, B, C or D by pure luck, which sometimes gives the same letter four times in a row. Now each letter is used equally often, and never more than twice in a row.

## The clock runs on the server

In a timed quiz the browser only shows the countdown. The server remembers when you started and refuses answers that come too late, so reloading the page or changing the computer's clock gives nobody extra time. It also doesn't say whether an answer was right until the quiz is over.

Questions you didn't get to count in the score, but they aren't added to your reviews. Running out of time isn't the same as not knowing.

## A topic is covered only with a sentence to prove it

For the syllabus check I first asked the AI whether a passage explains a topic. It said yes too easily. A passage about switching threads counted as "CPU scheduling", and an exam question about conditional probability counted as notes on it. Now it also has to copy the sentence that explains the topic. The code checks that the sentence is really there and isn't an exercise, and the AI judges that one sentence again.

It also said there was nothing on "Domain Name System" when the notes said "DNS". The code now matches short names with long ones before asking.

The Ask page answers syllabus questions from the saved check instead of asking the AI again. That way it always says the same as the Syllabus page.

## Counting is the database's job

I asked "how many documents does my library has as of now" and the answer was my own question with a page number behind it. Two things went wrong. The AI only sees a few passages, and no passage says how many files there are. And the check that every answer must point to a page was happy, because there was a page number.

So questions about the library itself never reach the AI now. The database counts, which is always right and takes no time. To recognise such a question, every word in it has to be on a short list of known words. "How many documents do I have?" passes, but "how many documents does a court need?" doesn't, because of "court" and "need". Missing one of these questions is better than wrongly catching a real one.

An answer that only repeats the question is now thrown away too.

## A model on my own computer

Qwen3 4B is free and private, and it fits on a laptop graphics card. Bigger models write better answers. The rest of the app only knows "write text" and "fill in this form", so switching to a hosted model means changing one file.

## Key takeaways work differently

Search finds a few passages, which is no use for "what's this book about?". So a long source is read part by part, each part gets a short summary, and the answer is written from those. The summaries are saved, so the wait only happens once per version. Short sources skip this and are read as they are.

## Not trusting the model to pick the source

"The book I added last week" needs the right book. The model gets a list of titles with "last week" or "yesterday" already worked out, since small models are bad at counting days. It also picked sources when nobody mentioned one, which hid the right page. Now the code ignores a pick unless the question has a time in it or a word from the title. "Yesterday" follows UTC for now, so it can be off late at night.

## Comparing exact sentences, not summaries

My first version had the AI pull out the main claims in its own words. It looked neat, but it missed most conflicts in one test. The reason surprised me: when my notes said something wrong, the AI quietly fixed it while rewording, so there was nothing left to disagree with. Now it compares the exact sentences. Nothing can be made up, and the quotes on the page are always real.

## Four votes for every result

A small model is bad at deciding whether two sentences conflict. Sometimes it even changes its mind when I swap their order. So it's asked four times: twice quickly, twice more carefully, with the order swapped. Three have to match. Most pairs are clearly unrelated and stop after the two quick ones.

## Only the related parts get compared

Comparing every sentence with every other one would take hours for a book. First, search finds the 30 passages in a new source that are closest to something you already have. Then each sentence is only compared with its three nearest neighbours. This misses some things, but adding a tenth book costs about the same as adding the second.

## Plain lines instead of JSON

Forcing the model to answer in strict JSON took about four times as long per word. For the small background questions it replies in plain text, and the code treats anything unexpected as "unrelated".

## The answer appears while it's being written

The server sends one small piece of JSON per line. It's simpler than keeping a two-way connection open. If you press Stop or close the page, the model stops too, and nothing half-finished is saved.

## The insights page doesn't use AI

I expected to need the AI here, but everything the page shows was already in the database: quiz answers, questions, comparisons and syllabus checks. The useful part is putting them together. "You got this wrong, and your two sources disagree about it" comes from two tables that knew nothing about each other. Plain queries make the page instant, and the numbers are always right.

A topic needs at least two answered questions before it's called weak, and only the newest answer to each question counts. So once you learn something, it leaves the page.

## Pictures and Word files

A picture is put in a PDF as soon as it arrives. That way search, page numbers, sticky notes and quizzes work on it with no extra code. The picture is drawn again on the way, which turns it upright and drops hidden details like the location.

Word files have no fixed pages, so there's no page to link to. They become notes instead, and you can edit them. I wrote a small reader for them so that equations could be kept, which matter a lot in maths notes.

That reader opens files from strangers, so it has limits on size, on how deep things are nested and on how many parts there are. My first version could be frozen by a few nested square roots.

The server looks at the first bytes of a file to see what it is. A name ending in .pdf proves nothing.

## Handwriting

The reader for scans only knows printed letters, and found nothing at all in my handwritten notes. GLM-OCR is a small AI model made for documents, and it could read them. It's slow, so it only gets the pages the first reader gives up on.

It runs in a separate process. If the graphics card runs out of memory, that process stops and the app carries on. When a file is done the process ends, which gives the memory back to the model that answers questions.

The two models also have to take turns. My first version read my notes while the other model was comparing new books, and a page went from 12 seconds to over 3 minutes. Now comparing waits until the reading is done.

Smaller pictures were better. At 1150 pixels a page took half as long as at 1500, with slightly more words right.

AI readers can make things up, so I also gave it an empty page, a lined page and a drawing. It answered with a letter or two at most, and answers that short are thrown away.

## A limit that two uploads can't slip past

Adding up someone's files and then saving a new one sounds enough. But two uploads at the same moment would both see free space and both be saved. So the check and the save happen in one transaction that first locks the person's row. The second upload waits, then sees the real total.

Only files and notes count. The search data made from them doesn't, because nobody could guess that number.

## Deleting an account

The database removes everything that belongs to a person by itself, through its foreign keys. A test looks up every table with a `user_id`, so a table I add later can't be forgotten.

The files are harder, because they live in a different place, and that place can be down. So their names go on a list in the same transaction that deletes the person. Then the files are removed, and whatever fails is tried again within the hour.

## Forgotten passwords

The link holds a random token that works once, for an hour. The database only has a hash of it, like with sessions. It sits after the # in the address, because browsers don't send that part to servers, so it never ends up in a log.

The page says the same thing whether or not an email has an account. Otherwise anyone could use it to find out who is signed up. The answer also doesn't wait for the email to be sent, since a slower answer would give it away too.

A new password logs out every other device. The website's address in the email comes from a setting and not from the request. A request can claim any address, and then the link would lead to someone else's site.

## Everyone gets their own demo

One shared demo account would be easier, but then visitors would see and delete each other's things. So each visitor gets a copy.

Reading and comparing the samples takes minutes, so that happens once, for a hidden account. A demo copies the finished rows, which takes well under a second. The PDFs aren't copied. They're shared, and a file is only removed when nobody points to it any more.

## Sticky notes in search

They get their own list above the files. A note of five words can't be ranked fairly against a full page.

Meaning is weak for such short texts. When I tried ten notes, one about nothing related still scored 0.81 out of 1. So a note mostly has to share a word with the search, and meaning alone only counts from 0.82. That misses some, but a wrong note at the top of the page is worse.

## Things I tried that didn't help

- Letting the AI rewrite every question before searching: slower, and no more right pages
- Longer instructions about matching meaning: more answers, but not more right ones. A one-line reminder at the end about page numbers worked better (21 to 26 of 50)
- Smaller passages
- A second model that re-reads the top results: slower, with no clear gain
- Giving rare words more weight: 32 of 50 instead of 34

The differences were tiny either way, so I kept the simpler version.
