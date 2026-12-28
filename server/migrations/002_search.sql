CREATE EXTENSION IF NOT EXISTS vector;

-- A source is queued, then processing, then ready (searchable) or failed.
ALTER TABLE sources ALTER COLUMN status SET DEFAULT 'queued';
UPDATE sources SET status = 'queued';
ALTER TABLE sources
  ADD CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  ADD COLUMN problem text,                       -- why it failed, in words for the user
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN revision integer NOT NULL DEFAULT 1; -- goes up on each edit

CREATE INDEX sources_queue ON sources (added_at) WHERE status = 'queued';

-- One passage of a source: what search finds and points to.
CREATE TABLE chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  position integer NOT NULL,
  page integer,                                  -- PDFs only
  text text NOT NULL,
  embedding vector(384) NOT NULL,
  search_text tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED
);

CREATE INDEX chunks_source ON chunks (source_id);
CREATE INDEX chunks_user ON chunks (user_id);
CREATE INDEX chunks_words ON chunks USING gin (search_text);
