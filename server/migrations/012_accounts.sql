-- Links for choosing a new password. Like sessions, only a hash is stored.
CREATE TABLE password_resets (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_resets_user ON password_resets (user_id);
CREATE INDEX sessions_user ON sessions (user_id);

ALTER TABLE users
  ADD COLUMN demo_until timestamptz, -- only for demo visitors, who are deleted after this
  ADD COLUMN sample text UNIQUE;     -- only for the account whose library is copied for each demo: its version

-- Files whose rows are gone. Written together with the deletion, so a file can't be forgotten
-- when the storage fails or the server stops at the wrong moment.
CREATE TABLE old_files (file_key text PRIMARY KEY);
CREATE INDEX sources_file ON sources (file_key);

-- Without this, deleting a source reads through every claim there is.
CREATE INDEX claims_source ON claims (source_id);

-- Sticky notes can be searched. The embedding is made when someone searches, and is empty until then.
ALTER TABLE stickies
  ADD COLUMN embedding vector(384),
  ADD COLUMN search_text tsvector GENERATED ALWAYS AS (to_tsvector('english', body)) STORED;
