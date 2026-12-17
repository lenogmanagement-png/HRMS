import { readFile } from "node:fs/promises";
import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { documentAllowed } from "../lib/fteIcsDocuments";
import {
  permitted,
  type Grant,
  type Batch,
  type Summary,
} from "../lib/fteIcsPolicy";

const positive = z.number().int().positive();
const uuid = z.uuid();
export const operation = z.strictObject({
  summaryId: uuid,
  version: positive,
  kind: z.enum(["source", "summary"]),
  action: z.enum(["upload", "preview", "download"]),
});
export type Operation = z.infer<typeof operation>;
const enrollment = z.strictObject({
  actorId: positive,
  scope: z.discriminatedUnion("role", [
    z.strictObject({
      role: z.literal("initiator"),
      manageStamps: z.literal(true).optional(),
    }),
    z
      .strictObject({
        role: z.literal("hod"),
        useAdminAssignments: z.literal(true).optional(),
        departmentId: positive.optional(),
        departmentIds: z.array(positive).min(1).optional(),
      })
      .refine(
        (s) =>
          [s.departmentId, s.departmentIds, s.useAdminAssignments].filter(
            Boolean,
          ).length === 1,
      ),
    z.strictObject({ role: z.literal("ceo") }),
  ]),
});
export type Identity = z.infer<typeof enrollment> & { fingerprint: string };
// A live admin grant can narrow, never expand, the independent certificate enrollment.
export function restrictHod(g: Grant, scope: Identity["scope"]) {
  // Only independent enrollment can opt into live routing without a fixed cap.
  if (scope.role === "hod" && scope.useAdminAssignments) return;
  const enrolled =
    scope.role === "hod" ? (scope.departmentIds ?? [scope.departmentId!]) : [];
  g.departmentIds = g.departmentIds.filter((id) => enrolled.includes(id));
  g.hod = g.hod && g.departmentIds.length > 0;
}
export class Denied extends Error {}

export async function identity(
  registry: string,
  fingerprint: string,
): Promise<Identity> {
  const records = JSON.parse(await readFile(registry, "utf8"));
  const result = enrollment.safeParse(records[fingerprint]);
  if (!result.success) throw new Denied();
  return { ...result.data, fingerprint };
}

const timestamp = z.iso
  .datetime({ offset: true })
  .transform((t) => new Date(t));
const mark = z
  .strictObject({ userId: positive, version: positive, at: timestamp })
  .nullable();
export const summary = z
  .strictObject({
    id: uuid,
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    departmentId: positive,
    initiatorId: positive,
    reviewerId: positive,
    version: positive,
    sourceFileId: uuid,
    pdfId: uuid,
    validated: z.boolean(),
    archivedAt: timestamp.optional(),
    prepared: mark,
    reviewed: mark,
    signed: mark,
    returnedFrom: z
      .strictObject({
        version: positive,
        reviewerId: positive,
        reassignedTo: positive.optional(),
      })
      .optional(),
    status: z.enum([
      "draft",
      "submitted",
      "returned",
      "reviewed",
      "approved",
      "rejected",
    ]),
  })
  .refine((s) => s.sourceFileId !== s.pdfId && s.initiatorId !== s.reviewerId);
const batch = z.strictObject({
  id: uuid,
  month: z.string(),
  status: z.enum(["pending", "approved", "rejected"]),
  approverId: positive,
  requiredDepartmentIds: z.array(positive),
  summaries: z.array(summary),
});

// All routing fields come from the trusted workflow projection in one snapshot.
// Both the enrollment and the live grant must authorize the same role.
export async function access(who: Identity, op: Operation) {
  const {
    rows: [row],
  } = await pool.query(
    `
   SELECT to_jsonb(e) AS grant, s.state, CASE WHEN b.id IS NOT NULL THEN
     jsonb_build_object('id',b.id,'status',b.status,'month',b.month,
       'approverId',b.approver_id,'requiredDepartmentIds',b.departments,
       'summaries',(SELECT jsonb_agg(m.state ORDER BY m.id) FROM fte_private.summaries m WHERE m.batch_id=b.id))
     END AS batch
   FROM fte_private.eligibility e
   JOIN fte_private.summaries s ON s.id=$2 AND s.version=$3
   LEFT JOIN fte_private.batches b ON b.id=s.batch_id
   WHERE e."userId"=$1 AND to_jsonb(s)->>'cycle_id' IS NULL`,
    [who.actorId, op.summaryId, op.version],
  );
  if (!row) throw new Denied();
  const g: Grant = row.grant;
  const { scope } = who;
  g.initiator = g.initiator && scope.role === "initiator";
  restrictHod(g, scope);
  g.ceo = g.ceo && scope.role === "ceo";
  const b: Batch | undefined = row.batch ? batch.parse(row.batch) : undefined;
  const s: Summary | undefined = b
    ? b.summaries.find((x) => x.id === op.summaryId && x.version === op.version)
    : summary.parse(row.state);
  if (!s || s.id !== op.summaryId || s.version !== op.version)
    throw new Denied();
  const fileId = op.kind === "source" ? s.sourceFileId : s.pdfId;
  if (op.action === "upload") {
    if (!permitted(g, "upload", s, b)) throw new Denied();
  } else {
    const allowed = await documentAllowed(
      g,
      s,
      b,
      {
        actorId: who.actorId,
        grantRevision: g.revision,
        summaryId: s.id,
        version: s.version,
        kind: op.kind,
        action: op.action,
        fileId,
        batchId: b?.id,
      },
      async (req) =>
        req.actorId === who.actorId && (g.initiator || g.hod || g.ceo),
    );
    if (!allowed) throw new Denied();
  }
  return {
    fileId,
    revision: g.revision,
    binding: Buffer.from(
      JSON.stringify([
        "fte-ics/v1",
        s.id,
        s.version,
        s.month,
        s.departmentId,
        s.initiatorId,
        op.kind,
        fileId,
      ]),
    ),
    snapshot: JSON.stringify([who, g, s, b]),
  };
}
