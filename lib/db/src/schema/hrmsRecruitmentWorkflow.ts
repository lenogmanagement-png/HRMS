import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  boolean,
  jsonb,
  date,
  index,
  uniqueIndex,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { companiesTable } from "./companies";
import { employeesTable } from "./employees";
import { hrmsDepartmentsTable } from "./hrmsReference";
import { hrmsRecruitmentRequestsTable } from "./hrmsRecruitment";
const time = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
export const recruitmentCandidates = pgTable("hrms_recruitment_candidates", {
  id: serial("id").primaryKey(),
  fullName: text("full_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  createdBy: integer("created_by")
    .notNull()
    .references(() => usersTable.id),
  createdAt: time(),
});
export const recruitmentAssignments = pgTable(
  "hrms_recruitment_role_assignments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id),
    companyId: integer("company_id")
      .notNull()
      .references(() => companiesTable.id),
    departmentId: integer("department_id").references(
      () => hrmsDepartmentsTable.id,
    ),
    responsibility: text("responsibility").notNull(),
    sensitive: boolean("sensitive").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdBy: integer("created_by")
      .notNull()
      .references(() => usersTable.id),
    createdAt: time(),
  },
  (t) => [
    index("recruitment_assignment_scope_idx").on(
      t.userId,
      t.companyId,
      t.departmentId,
    ),
    uniqueIndex("recruitment_active_assignment_unique")
      .on(
        t.userId,
        t.companyId,
        sql`coalesce(${t.departmentId},0)`,
        t.responsibility,
      )
      .where(sql`${t.active}`),
  ],
);
export const recruitmentApplications = pgTable(
  "hrms_recruitment_applications",
  {
    id: serial("id").primaryKey(),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => recruitmentCandidates.id),
    rrfId: integer("rrf_id").references(() => hrmsRecruitmentRequestsTable.id),
    unlinkedReason: text("unlinked_reason"),
    companyId: integer("company_id")
      .notNull()
      .references(() => companiesTable.id),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id),
    position: text("position").notNull(),
    source: text("source").notNull(),
    processVersion: integer("process_version").notNull().default(1),
    stage: integer("stage").notNull().default(1),
    status: text("status").notNull().default("draft"),
    approvalStatus: text("approval_status").notNull().default("none"),
    outcome: text("outcome"),
    assignedUserId: integer("assigned_user_id")
      .notNull()
      .references(() => usersTable.id),
    hodId: integer("hod_id").references(() => usersTable.id),
    employeeId: integer("employee_id").references(() => employeesTable.id),
    version: integer("version").notNull().default(1),
    createdBy: integer("created_by")
      .notNull()
      .references(() => usersTable.id),
    createdAt: time(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("recruitment_application_scope_idx").on(
      t.companyId,
      t.departmentId,
      t.stage,
    ),
    index("recruitment_application_candidate_idx").on(t.candidateId),
    index("recruitment_application_rrf_idx").on(t.rrfId),
    check("recruitment_stage_range", sql`${t.stage} BETWEEN 1 AND 11`),
    check(
      "recruitment_rrf_or_authorisation",
      sql`${t.rrfId} IS NOT NULL OR (${t.unlinkedReason} IS NOT NULL AND length(trim(${t.unlinkedReason})) > 0)`,
    ),
    check(
      "recruitment_terminal_outcome",
      sql`${t.outcome} IS NULL OR ${t.outcome} IN ('not_shortlisted','not_selected_for_interview','kiv','unsuccessful','declined','withdrawn','completed')`,
    ),
  ],
);
export const recruitmentDocuments = pgTable(
  "hrms_recruitment_documents",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => recruitmentApplications.id),
    offerId: integer("offer_id").references(
      (): AnyPgColumn => recruitmentOffers.id,
    ),
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    data: text("data").notNull(),
    sha256: text("sha256").notNull(),
    uploadedBy: integer("uploaded_by")
      .notNull()
      .references(() => usersTable.id),
    verifiedBy: integer("verified_by").references(() => usersTable.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    remarks: text("remarks"),
    createdAt: time(),
  },
  (t) => [
    index("recruitment_document_offer_idx").on(t.offerId),
    uniqueIndex("recruitment_document_version_idx").on(
      t.applicationId,
      t.kind,
      t.version,
    ),
  ],
);
// Stage records are append-only snapshots; typed action schemas validate their contents.
const recordColumns = () => ({
  id: serial("id").primaryKey(),
  applicationId: integer("application_id")
    .notNull()
    .references(() => recruitmentApplications.id),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  actorId: integer("actor_id")
    .notNull()
    .references(() => usersTable.id),
  createdAt: time(),
});
export const recruitmentScreenings = pgTable(
  "hrms_recruitment_screenings",
  recordColumns(),
  (t) => [index("recruitment_screening_app_idx").on(t.applicationId)],
);
export const recruitmentHodReviews = pgTable(
  "hrms_recruitment_hod_reviews",
  recordColumns(),
  (t) => [index("recruitment_hod_app_idx").on(t.applicationId)],
);
export const recruitmentInterviews = pgTable("hrms_recruitment_interviews", {
  ...recordColumns(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  duration: integer("duration").notNull().default(60),
  status: text("status").notNull().default("proposed"),
});
export const recruitmentInterviewers = pgTable(
  "hrms_recruitment_interviewers",
  {
    id: serial("id").primaryKey(),
    interviewId: integer("interview_id")
      .notNull()
      .references(() => recruitmentInterviews.id),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id),
  },
  (t) => [
    uniqueIndex("recruitment_interviewer_unique").on(t.interviewId, t.userId),
  ],
);
export const recruitmentAssessments = pgTable(
  "hrms_recruitment_assessments",
  recordColumns(),
);
export const recruitmentEvaluations = pgTable(
  "hrms_recruitment_evaluations",
  {
    ...recordColumns(),
    interviewId: integer("interview_id")
      .notNull()
      .references(() => recruitmentInterviews.id),
  },
  (t) => [
    uniqueIndex("recruitment_evaluation_once").on(t.interviewId, t.actorId),
  ],
);
export const recruitmentRecommendations = pgTable(
  "hrms_recruitment_recommendations",
  {
    ...recordColumns(),
    version: integer("version").notNull(),
    status: text("status").notNull().default("draft"),
    ceoId: integer("ceo_id")
      .notNull()
      .references(() => usersTable.id),
  },
  (t) => [
    uniqueIndex("recruitment_recommendation_version").on(
      t.applicationId,
      t.version,
    ),
  ],
);
export const recruitmentOffers = pgTable(
  "hrms_recruitment_offers",
  {
    ...recordColumns(),
    version: integer("version").notNull(),
    recommendationId: integer("recommendation_id")
      .notNull()
      .references(() => recruitmentRecommendations.id),
    status: text("status").notNull().default("draft"),
    signatoryId: integer("signatory_id")
      .notNull()
      .references(() => usersTable.id),
    documentId: integer("document_id")
      .notNull()
      .references(() => recruitmentDocuments.id),
    expiresOn: date("expires_on"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("recruitment_offer_version").on(t.applicationId, t.version),
  ],
);
export const recruitmentApprovals = pgTable(
  "hrms_recruitment_approvals",
  {
    ...recordColumns(),
    recommendationId: integer("recommendation_id").references(
      () => recruitmentRecommendations.id,
    ),
    offerId: integer("offer_id").references(() => recruitmentOffers.id),
    decision: text("decision").notNull(),
  },
  (t) => [
    check(
      "recruitment_approval_target",
      sql`(${t.recommendationId} IS NOT NULL)::integer + (${t.offerId} IS NOT NULL)::integer = 1`,
    ),
  ],
);
export const recruitmentAcceptances = pgTable("hrms_recruitment_acceptances", {
  ...recordColumns(),
  offerId: integer("offer_id")
    .notNull()
    .references(() => recruitmentOffers.id),
  decision: text("decision").notNull(),
});
export const recruitmentRequirements = pgTable(
  "hrms_recruitment_requirements",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => recruitmentApplications.id),
    kind: text("kind").notNull(),
    required: boolean("required").notNull(),
    status: text("status").notNull().default("missing"),
    documentId: integer("document_id").references(
      () => recruitmentDocuments.id,
    ),
    verifiedBy: integer("verified_by").references(() => usersTable.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    remarks: text("remarks"),
  },
  (t) => [
    uniqueIndex("recruitment_requirement_kind").on(t.applicationId, t.kind),
  ],
);
export const recruitmentTemplates = pgTable("hrms_recruitment_templates", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id")
    .notNull()
    .references(() => companiesTable.id),
  kind: text("kind").notNull(),
  employmentType: text("employment_type"),
  name: text("name").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdBy: integer("created_by")
    .notNull()
    .references(() => usersTable.id),
  createdAt: time(),
});
export const recruitmentTasks = pgTable(
  "hrms_recruitment_onboarding_tasks",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => recruitmentApplications.id),
    category: text("category").notNull(),
    title: text("title").notNull(),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id),
    assignedUserId: integer("assigned_user_id")
      .notNull()
      .references(() => usersTable.id),
    dueDate: date("due_date").notNull(),
    required: boolean("required").notNull(),
    evidenceRequired: boolean("evidence_required").notNull(),
    status: text("status").notNull().default("not_started"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    remarks: text("remarks"),
    documentId: integer("document_id").references(
      () => recruitmentDocuments.id,
    ),
  },
  (t) => [
    index("recruitment_task_assignee_due_idx").on(t.assignedUserId, t.dueDate),
    index("recruitment_task_application_idx").on(t.applicationId),
  ],
);
export const recruitmentFulfilments = pgTable(
  "hrms_recruitment_fulfilments",
  {
    id: serial("id").primaryKey(),
    rrfId: integer("rrf_id")
      .notNull()
      .references(() => hrmsRecruitmentRequestsTable.id),
    applicationId: integer("application_id")
      .notNull()
      .unique()
      .references(() => recruitmentApplications.id),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employeesTable.id),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull(),
    createdAt: time(),
  },
  (t) => [
    uniqueIndex("recruitment_fulfilment_employee").on(t.rrfId, t.employeeId),
  ],
);
export const recruitmentEmployeeCompanies = pgTable(
  "hrms_recruitment_employee_companies",
  {
    id: serial("id").primaryKey(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employeesTable.id),
    companyId: integer("company_id")
      .notNull()
      .references(() => companiesTable.id),
    applicationId: integer("application_id")
      .notNull()
      .unique()
      .references(() => recruitmentApplications.id),
    createdAt: time(),
  },
);
export const recruitmentCommunications = pgTable(
  "hrms_recruitment_communications",
  {
    ...recordColumns(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    recipientId: integer("recipient_id").references(() => usersTable.id),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  },
  (t) => [
    index("recruitment_communication_recipient_idx").on(
      t.recipientId,
      t.acknowledgedAt,
    ),
  ],
);
export const recruitmentAudit = pgTable(
  "hrms_recruitment_audit_events",
  {
    ...recordColumns(),
    action: text("action").notNull(),
    fromStage: integer("from_stage").notNull(),
    toStage: integer("to_stage").notNull(),
    requestKey: text("request_key").notNull(),
  },
  (t) => [
    uniqueIndex("recruitment_action_idempotency").on(
      t.applicationId,
      t.requestKey,
    ),
    index("recruitment_audit_application_idx").on(t.applicationId),
  ],
);
export const recruitmentAdministrationEvents = pgTable(
  "hrms_recruitment_administration_events",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companiesTable.id),
    actorId: integer("actor_id")
      .notNull()
      .references(() => usersTable.id),
    action: text("action").notNull(),
    entityId: integer("entity_id").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: time(),
  },
);
