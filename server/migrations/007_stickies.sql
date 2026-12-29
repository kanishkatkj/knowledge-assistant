-- Sticky notes on the pages of a PDF. x and y are shares of the page's width and height,
-- so a note stays at its place at every zoom level.
CREATE TABLE stickies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  page integer NOT NULL CHECK (page > 0),
  x real NOT NULL CHECK (x BETWEEN 0 AND 1),
  y real NOT NULL CHECK (y BETWEEN 0 AND 1),
  color text NOT NULL CHECK (color IN ('yellow', 'pink', 'blue', 'green', 'purple')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stickies_source ON stickies (source_id, page);
