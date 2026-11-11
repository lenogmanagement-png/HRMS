/** RRF-centred seven-stage process. Existing eleven-stage records remain unchanged. */
import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  jsonb,
  boolean,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { companiesTable } from "./companies";
import { hrmsDepartmentsTable } from "./hrmsReference";
import { hrmsRecruitmentRequestsTable } from "./hrmsRecruitment";
import { employeesTable } from "./employees";
import { recruitmentApplications } from "./hrmsRecruitmentWorkflow";
const time = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
export const rrfFlows = pgTable(
  "hrms_rrf_flows",
  {
    id: serial("id").primaryKey(),
    rrfId: integer("rrf_id")
      .notNull()
      .unique()
      .references(() => hrmsRecruitmentRequestsTable.id),
    requesterId: integer("requester_id")
      .notNull()
      .references(() => usersTable.id),
    approverId: integer("approver_id")
      .notNull()
      .references(() => usersTable.id),
    stage: integer("stage").notNull().default(2),
    status: text("status").notNull().default("pending_approval"),
    version: integer("version").notNull().default(1),
    approvalRound: integer("approval_round").notNull().default(1),
    hrAcknowledgedBy: integer("hr_acknowledged_by").references(
      () => usersTable.id,
    ),
    createdAt: time(),
  },
  (t) => [check("rrf_flow_stage", sql`${t.stage} between 2 and 7`)],
);
export const rrfCandidates = pgTable(
  "hrms_rrf_candidate_flows",
  {
    id: serial("id").primaryKey(),
    flowId: integer("flow_id")
      .notNull()
      .references(() => rrfFlows.id),
    applicationId: integer("application_id")
      .notNull()
      .unique()
      .references(() => recruitmentApplications.id),
    stage: integer("stage").notNull().default(3),
    status: text("status").notNull().default("documents"),
    version: integer("version").notNull().default(1),
    staffData: jsonb("staff_data").$type<Record<string, any>>(),
    createdAt: time(),
  },
  (t) => [check("rrf_candidate_stage", sql`${t.stage} between 3 and 7`)],
);
export const rrfRecommendations = pgTable(
  "hrms_rrf_recommendations",
  {
    id: serial("id").primaryKey(),
    candidateFlowId: integer("candidate_flow_id")
      .notNull()
      .references(() => rrfCandidates.id),
    version: integer("version").notNull(),
    result: text("result").notNull(),
    data: jsonb("data").notNull().$type<Record<string, any>>(),
    reviewerId: integer("reviewer_id")
      .notNull()
      .references(() => usersTable.id),
    createdBy: integer("created_by")
      .notNull()
      .references(() => usersTable.id),
    createdAt: time(),
  },
  (t) => [
    uniqueIndex("rrf_recommendation_version").on(t.candidateFlowId, t.version),
  ],
);
export const rrfSignatures = pgTable(
  "hrms_rrf_signatures",
  {
    id: serial("id").primaryKey(),
    flowId: integer("flow_id")
      .notNull()
      .references(() => rrfFlows.id),
    recommendationId: integer("recommendation_id").references(
      () => rrfRecommendations.id,
    ),
    round: integer("round").notNull(),
    slot: text("slot").notNull(),
    actorId: integer("actor_id")
      .notNull()
      .references(() => usersTable.id),
    snapshot: jsonb("snapshot").notNull().$type<Record<string, any>>(),
    createdAt: time(),
  },
  (t) => [
    uniqueIndex("rrf_signature_once").on(
      t.flowId,
      sql`coalesce(${t.recommendationId},0)`,
      t.round,
      t.slot,
    ),
  ],
);
export const rrfChecklists = pgTable(
  "hrms_rrf_checklists",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companiesTable.id),
    departmentId: integer("department_id").references(
      () => hrmsDepartmentsTable.id,
    ),
    classification: text("classification").notNull(),
    name: text("name").notNull(),
    items: jsonb("items").notNull().$type<
      Array<{
        title: string;
        category: string;
        required: boolean;
        evidenceRequired: boolean;
      }>
    >(),
    archivedBy: integer("archived_by").references(() => usersTable.id),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    createdBy: integer("created_by")
      .notNull()
      .references(() => usersTable.id),
    createdAt: time(),
  },
  (t) => [
    check("rrf_checklist_type", sql`${t.classification} in ('FTE','ICS')`),
  ],
);
export const rrfEvents = pgTable(
  "hrms_rrf_events",
  {
    id: serial("id").primaryKey(),
    flowId: integer("flow_id")
      .notNull()
      .references(() => rrfFlows.id),
    candidateFlowId: integer("candidate_flow_id").references(
      () => rrfCandidates.id,
    ),
    actorId: integer("actor_id")
      .notNull()
      .references(() => usersTable.id),
    action: text("action").notNull(),
    requestKey: text("request_key").notNull(),
    inputHash: text("input_hash").notNull(),
    data: jsonb("data").notNull().$type<Record<string, any>>(),
    createdAt: time(),
  },
  (t) => [uniqueIndex("rrf_event_request_key").on(t.flowId, t.requestKey)],
);
export const rrfReports = pgTable("hrms_rrf_reports", {
  id: serial("id").primaryKey(),
  candidateFlowId: integer("candidate_flow_id")
    .notNull()
    .unique()
    .references(() => rrfCandidates.id),
  employeeId: integer("employee_id")
    .notNull()
    .references(() => employeesTable.id),
  snapshot: jsonb("snapshot").notNull().$type<Record<string, any>>(),
  createdBy: integer("created_by")
    .notNull()
    .references(() => usersTable.id),
  createdAt: time(),
});
export const rrfNotifications = pgTable("hrms_rrf_notifications", {
  id: serial("id").primaryKey(),
  flowId: integer("flow_id")
    .notNull()
    .references(() => rrfFlows.id),
  recipientId: integer("recipient_id")
    .notNull()
    .references(() => usersTable.id),
  message: text("message").notNull(),
  read: boolean("read").notNull().default(false),
  createdAt: time(),
});
