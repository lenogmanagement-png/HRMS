-- Outbox for the HRMS → ODOS external manpower sync.
CREATE TABLE IF NOT EXISTS odos_sync_outbox (
  id bigserial PRIMARY KEY, event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  event text NOT NULL, hrms_id integer NOT NULL, payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz, delivered_at timestamptz, last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS odos_sync_outbox_pending_idx ON odos_sync_outbox(next_attempt_at, delivered_at);
CREATE INDEX IF NOT EXISTS odos_sync_outbox_hrms_idx ON odos_sync_outbox(hrms_id);
