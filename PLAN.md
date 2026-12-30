# Plan

Plenty of apps let you chat with a PDF. I want this one to look across everything you've saved and tell you how it fits together.

For example:

- three of your sources agree on something
- your book and your notes contradict each other
- two articles describe the same idea under different names
- you're preparing for backend interviews but have nothing saved on rate limiting

Each of these has to show where it came from. If the app can't back something up, it shouldn't say it.

## Progress

- [x] Accounts, notes and PDF upload
- [ ] Put it online
- [x] Search by meaning as well as by exact words
- [x] Ask questions and get answers with page numbers
- [x] Compare what different sources say
- [x] Read scanned PDFs
- [x] Categories, by hand or sorted by the app
- [x] Home page, light and dark theme with a lamp to switch
- [x] Sticky notes on the pages of a PDF
- [x] Quizzes and flashcards made from my own notes and PDFs
- [x] Timed quizzes, with strong and weak points
- [x] Check my notes against my syllabus
- [x] An insights page
- [x] Upload pictures and Word files
- [x] Read handwritten notes
- [x] A storage limit, deleting an account, and new passwords by email
- [x] A demo without signing up
- [x] Find sticky notes with search
- [x] Tests that run by themselves on GitHub

For quizzes, every question links to the page it came from, and gets checked against that page before I see it.

Email is a maybe, because reading someone's inbox needs a lot more care.

## How I'll know it works

For search, I have a set of questions where I already know the right page, and I count how often the app finds it. For answers, I check whether they point to the right page and whether the app admits it when the answer isn't there. The current scores are in the README. For comparing sources, I put it up against a plain search. I planned to judge the answers myself without knowing which was which, but ended up letting a script check them, so anyone can repeat it. Comparing won by a small margin, and the numbers are in the README.
