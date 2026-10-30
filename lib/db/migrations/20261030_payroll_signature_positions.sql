-- Older signatures did not capture a position. Fill that missing field once
-- from the user's current profile; future signatures snapshot it when signed.
DO $$
DECLARE signing_step text;
BEGIN
  FOREACH signing_step IN ARRAY ARRAY['prepared', 'reviewed', 'approved'] LOOP
    UPDATE freelance_payroll_batches AS batch
    SET workflow = jsonb_set(batch.workflow, ARRAY[signing_step, 'position'], to_jsonb(coalesce(signer.position, '')))
    FROM users AS signer
    WHERE batch.workflow ? signing_step
      AND NOT (batch.workflow -> signing_step ? 'position')
      AND batch.workflow -> signing_step ->> 'userId' = signer.id::text;
  END LOOP;
END $$;
