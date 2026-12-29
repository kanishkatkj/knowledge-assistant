-- Two questions can ask for the same fact in other words, for example from two files.
ALTER TABLE questions
  ADD COLUMN meaning vector(384), -- of the question and its answer; empty until compared with the others
  ADD COLUMN fact uuid;           -- the first question about the same fact; empty when this is the first
