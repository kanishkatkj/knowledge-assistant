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

Sending files straight to cloud storage would scale better. Going through the server is simpler and lets it check the file first. The catch is that each upload sits in memory for a moment, which is why the limit is 25 MB.
