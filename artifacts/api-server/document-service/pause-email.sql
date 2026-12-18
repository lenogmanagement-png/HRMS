-- Apply as the schema owner on the verified target while the old worker is stopped.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS queue_notice ON fte_private.notices;
DROP VIEW IF EXISTS fte_private.notification_targets;
REVOKE SELECT ON fte_private.mail_queue FROM fte_workflow;
REVOKE UPDATE(attempts,due,sent_at) ON fte_private.mail_queue FROM fte_workflow;
COMMIT;
