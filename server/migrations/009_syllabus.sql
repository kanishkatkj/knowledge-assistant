-- A source that is a course syllabus, compared with the rest of the library.
CREATE TABLE syllabuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL UNIQUE REFERENCES sources(id) ON DELETE CASCADE,
  checked_at timestamptz,            -- when the last full check ended
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX syllabuses_user ON syllabuses (user_id);

CREATE TABLE syllabus_topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  syllabus_id uuid NOT NULL REFERENCES syllabuses(id) ON DELETE CASCADE,
  position integer NOT NULL,
  unit text NOT NULL,
  name text NOT NULL,
  -- covered: a passage explains it. mentioned: it is only named. Empty until checked.
  state text CHECK (state IN ('covered', 'mentioned', 'missing')),
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL, -- where it was found
  page integer,
  quote text
);
CREATE INDEX syllabus_topics_syllabus ON syllabus_topics (syllabus_id, position);
CREATE INDEX syllabus_topics_source ON syllabus_topics (source_id);

-- Timed quizzes. The clock runs on the server, from started_at.
ALTER TABLE quizzes ADD COLUMN seconds integer, ADD COLUMN started_at timestamptz, ADD COLUMN finished_at timestamptz;
