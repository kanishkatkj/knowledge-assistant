-- A multiple-choice question about one sentence of a source. Also used as a flashcard.
CREATE TABLE questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chunk_id uuid NOT NULL REFERENCES chunks(id) ON DELETE CASCADE, -- so an edit also removes old questions
  question text NOT NULL,
  options jsonb NOT NULL,            -- four texts, the first one is right
  topic text NOT NULL,
  quote text NOT NULL,               -- the sentence that proves the answer
  box integer NOT NULL DEFAULT 0,    -- right answers in a row, on different days
  due_at timestamptz,                -- when to ask again; empty until the first answer
  removed boolean NOT NULL DEFAULT false, -- the person said it is wrong
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, quote)
);
CREATE INDEX questions_user ON questions (user_id, due_at);
CREATE INDEX questions_chunk ON questions (chunk_id);

CREATE TABLE quizzes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('choice', 'cards')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quizzes_user ON quizzes (user_id, created_at DESC);

CREATE TABLE quiz_items (
  quiz_id uuid NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  position integer NOT NULL,
  choices jsonb NOT NULL,            -- the order the options are shown in, like [2, 0, 3, 1]
  picked integer,                    -- the option that was picked, as its place in questions.options
  correct boolean,                   -- empty until answered
  answered_at timestamptz,
  PRIMARY KEY (quiz_id, question_id)
);
CREATE INDEX quiz_items_question ON quiz_items (question_id);

-- The next sentence of this passage to write a question about. Empty when there are none left.
ALTER TABLE chunks ADD COLUMN quiz_next integer DEFAULT 0;
-- The topics of a source: { revision, names }. Worked out for its first quiz.
ALTER TABLE sources ADD COLUMN quiz_topics jsonb;
