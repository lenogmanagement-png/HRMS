import {
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Changes waiting to be sent to ODOS. A row is written in the same
 * transaction as the change it describes, so nothing that HRMS commits can be
 * missed; the id doubles as the `seq` ODOS orders updates by.
 */
export const odosSyncOutboxTable = pgTable(
  "odos_sync_outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    eventId: uuid("event_id").notNull().defaultRandom(),
    event: text("event")
      .$type<
        | "external_manpower.upserted"
        | "external_manpower.deleted"
        | "icp_srf_cost.upserted"
        | "ecs_payroll_month.upserted"
      >()
      .notNull(),
    /** The person's id; for icp_srf_cost events, the ODOS SRF id; for
     ecs_payroll_month events, the ecs_sop_worker_months id. */
    hrmsId: integer("hrms_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Set while one sender has the row, so two API instances don't both send.
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("odos_sync_outbox_pending_idx").on(t.nextAttemptAt, t.deliveredAt),
    index("odos_sync_outbox_hrms_idx").on(t.hrmsId),
  ],
);
