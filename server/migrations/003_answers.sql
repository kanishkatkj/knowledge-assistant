-- Summaries of a few pages at a time, made the first time someone asks about a whole source.
CREATE TABLE sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  revision integer NOT NULL,        -- the version of the source that was summarized
  position integer NOT NULL,
  page integer,                     -- first page; notes have none
  summary text NOT NULL,
  UNIQUE (source_id, revision, position)
);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user ON conversations (user_id, created_at DESC);

CREATE TABLE exchanges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  question text NOT NULL,
  answer text NOT NULL,
  found boolean NOT NULL,           -- false when the sources had no answer
  citations jsonb NOT NULL,         -- [{number, source_id, title, type, page}]
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exchanges_conversation ON exchanges (conversation_id, created_at);
