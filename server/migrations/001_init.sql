CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Only a hash of each session token is stored, so a leaked database
-- cannot be used to log in as someone.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('note', 'pdf')),
  title text NOT NULL,
  body text,          -- notes only
  file_key text,      -- PDFs only
  file_size integer,  -- PDFs only
  status text NOT NULL DEFAULT 'stored',
  added_at timestamptz NOT NULL DEFAULT now(),
  last_opened_at timestamptz,
  CHECK ((type = 'note' AND body IS NOT NULL) OR (type = 'pdf' AND file_key IS NOT NULL))
);

CREATE INDEX sources_user_added ON sources (user_id, added_at DESC);
