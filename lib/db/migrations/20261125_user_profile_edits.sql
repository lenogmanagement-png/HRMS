ALTER TABLE users
  ADD COLUMN IF NOT EXISTS name_edited_by_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS department_edited_by_admin boolean NOT NULL DEFAULT false;
