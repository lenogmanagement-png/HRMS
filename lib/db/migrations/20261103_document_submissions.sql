-- Monthly receipts inherit names and contract attachments from external_manpower.
CREATE TABLE IF NOT EXISTS external_document_submissions (
  manpower_id integer NOT NULL REFERENCES external_manpower(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  received boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_by integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (manpower_id, month)
);
