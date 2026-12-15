// Shared by the payroll API and the deployment preflight. Resolve relations
// through the connection's search path, just as the payroll queries do.
export const payrollStorageCheckSql = `
  WITH required(table_name, columns) AS (
    VALUES
      ('freelance_manpower', ARRAY['id']),
      ('freelance_categories', ARRAY['id', 'is_project', 'project_codes', 'odos_contract_id', 'odos_contract_label']),
      ('freelance_payroll', ARRAY['id', 'batch_id', 'group_id']),
      ('freelance_payroll_payslips', ARRAY['payroll_id', 'version', 'fingerprint', 'pdf', 'generated_by', 'generated_at']),
      ('freelance_payroll_groups', ARRAY['id', 'category_id', 'reference', 'reference_key', 'year', 'month', 'odos_srf_id', 'odos_srf']),
      ('icp_srf_sync_state', ARRAY['srf_id', 'payload', 'payload_hash', 'updated_at']),
      ('freelance_payroll_batches', ARRAY[
        'id', 'payment_status', 'payment_date', 'version', 'updated_by',
        'updated_at', 'approved_by', 'approved_by_name', 'approved_at',
        'workflow', 'source_batch_id'
      ]),
      ('freelance_project_codes', ARRAY['key', 'code']),
      ('users', ARRAY['position', 'is_management', 'is_payroll_hr']),
      ('user_signatures', ARRAY['user_id', 'image', 'updated_by', 'updated_at'])
  ), relations AS (
    SELECT *, to_regclass(table_name) AS relation FROM required
  ), missing AS (
    SELECT table_name AS name FROM relations WHERE relation IS NULL
    UNION ALL
    SELECT table_name || '.' || column_name
    FROM relations CROSS JOIN LATERAL unnest(columns) AS required_column(column_name)
    WHERE relation IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = relation AND attname = column_name
        AND attnum > 0 AND NOT attisdropped
    )
  )
  SELECT ARRAY(SELECT name FROM missing ORDER BY name) AS missing
`;
