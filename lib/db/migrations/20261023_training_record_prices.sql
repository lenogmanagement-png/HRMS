-- APPROVAL REQUIRED before applying to an existing HRMS database.
-- Additive only: no backfill, updates or deletes of employee/training/session data.
BEGIN;
CREATE TABLE IF NOT EXISTS hrms_training_record_prices (
  record_id integer PRIMARY KEY REFERENCES hrms_training_records(id) ON DELETE CASCADE,
  price numeric(14,2),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hrms_training_record_price_nonnegative CHECK (price >= 0)
);
COMMIT;
