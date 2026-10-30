ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_management boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_payroll_hr boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS user_signatures (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  image text NOT NULL,
  updated_by integer REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE freelance_payroll_batches ADD COLUMN IF NOT EXISTS workflow jsonb NOT NULL DEFAULT '{}'::jsonb;
