CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL
);
CREATE UNIQUE INDEX categories_name ON categories (user_id, lower(name));

-- Deleting a category keeps its files.
ALTER TABLE sources ADD COLUMN category_id uuid REFERENCES categories(id) ON DELETE SET NULL;
CREATE INDEX sources_category ON sources (category_id);

-- How a library looked before the app sorted it, until the person keeps the result or goes back.
CREATE TABLE old_arrangements (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  saved jsonb NOT NULL  -- { categories: [{ id, name }], files: [{ id, category_id }] }
);
