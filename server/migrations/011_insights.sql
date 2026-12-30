-- A question the library couldn't answer, which the person doesn't want to see on the insights page.
ALTER TABLE exchanges ADD COLUMN dismissed boolean NOT NULL DEFAULT false;
