-- One sentence of a source, in its exact words.
CREATE TABLE claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chunk_id uuid NOT NULL REFERENCES chunks(id) ON DELETE CASCADE, -- so an edit also removes old claims
  quote text NOT NULL,
  context text,                     -- the sentence before it, when needed to understand it
  embedding vector(384) NOT NULL,
  compared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX claims_user ON claims (user_id);
CREATE INDEX claims_chunk ON claims (chunk_id);
CREATE INDEX claims_waiting ON claims (created_at) WHERE NOT compared;

-- Two claims from different sources that agree or disagree.
CREATE TABLE comparisons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claim_a uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  claim_b uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  relation text NOT NULL CHECK (relation IN ('agree', 'conflict')),
  hidden boolean NOT NULL DEFAULT false, -- the person said it is wrong
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comparisons_user ON comparisons (user_id, created_at DESC);
CREATE INDEX comparisons_a ON comparisons (claim_a);
CREATE INDEX comparisons_b ON comparisons (claim_b);

-- match: not yet checked against the other sources. read: worth reading for claims.
-- skip: nothing similar elsewhere so far. done: read. Existing passages start at match too.
ALTER TABLE chunks ADD COLUMN claims_step text NOT NULL DEFAULT 'match'
  CHECK (claims_step IN ('match', 'read', 'skip', 'done'));
CREATE INDEX chunks_to_match ON chunks (source_id) WHERE claims_step = 'match';
CREATE INDEX chunks_to_read ON chunks (source_id) WHERE claims_step = 'read';
