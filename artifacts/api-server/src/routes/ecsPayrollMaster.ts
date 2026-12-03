import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Router, json } from "express";
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  ecsAssignments,
  ecsAudit,
  ecsImportPreviews,
  ecsContracts,
  ecsManpower,
  type PublicUser,
} from "@workspace/db";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  code,
  contractDefaults,
  date,
  manpowerSchema,
  masterFields,
  masterFieldKeys,
  requiredMasterFields,
  type ImportKind,
  type ImportPreview,
  type Manpower,
  type MasterRecord,
} from "@workspace/db/ecs-payroll";
import {
  audit,
  auditRecord,
  lockMaster,
  PayrollError,
  requireAssignmentRevisions,
  requirePayrollOperator,
  type Transaction,
} from "../lib/ecsPayrollStore";

const router = Router();
const effectiveDate = date.refine(
  (value) => value <= malaysiaToday(),
  "Enter an effective date on or before today",
);
const rowInput = z.object({
  row: z.number().int().min(2),
  values: z.object(
    Object.fromEntries(
      masterFieldKeys.map((key) => [key, z.string().nullable().optional()]),
    ),
  ),
});
const batchSchema = z.object({
  effectiveFrom: effectiveDate,
  rows: z.array(rowInput).min(1).max(5000),
  token: z.uuid().optional(),
});
type Batch = z.infer<typeof batchSchema>;

function assignmentProfile(profile: Manpower) {
  const { identity, ...assignment } = profile;
  return assignment;
}

type PersonChange = { profile: Manpower; previous?: MasterRecord };
const chunkSize = 500;
const previewLifetime = 30 * 60 * 1000;

async function savePeople(
  tx: Transaction,
  actor: PublicUser,
  updates: PersonChange[],
  effectiveFrom: string,
) {
  if (updates.length === 0) return;
  await requireAssignmentRevisions(tx);
  const contracts = new Map<string, typeof ecsContracts.$inferInsert>();
  for (const { profile } of updates) {
    if (contracts.has(profile.contractNumber)) continue;
    contracts.set(profile.contractNumber, {
      number: profile.contractNumber,
      name: profile.contractNumber,
      projectCode: "",
      defaults: contractDefaults,
    });
  }
  const registered = await tx
    .insert(ecsContracts)
    .values([...contracts.values()])
    .onConflictDoNothing()
    .returning();
  const logs = registered.map((contract) =>
    auditRecord(
      actor,
      "register contract from master list",
      contract.number,
      null,
      contract,
    ),
  );
  const people: (typeof ecsManpower.$inferInsert)[] = [];
  const assignments: (typeof ecsAssignments.$inferInsert)[] = [];
  const ending: string[] = [];
  const superseding: string[] = [];
  for (const { profile, previous } of updates) {
    const assignment = assignmentProfile(profile);
    const oldAssignment = previous && assignmentProfile(previous.profile);
    const changed = !previous || !isDeepStrictEqual(assignment, oldAssignment);
    const { staffId, contractNumber } = profile;
    const from = changed ? effectiveFrom : previous!.effectiveFrom;
    const version = (previous?.version ?? 0) + 1;
    people.push({ staffId, profile, effectiveFrom: from, version });
    if (changed) {
      if (previous) {
        if (previous.effectiveFrom === effectiveFrom) superseding.push(staffId);
        else ending.push(staffId);
      }
      assignments.push({
        staffId,
        from,
        revision: version,
        contractNumber,
        profile: assignment,
      });
    }
    logs.push(
      auditRecord(
        actor,
        previous ? "amend manpower" : "add manpower",
        staffId,
        previous
          ? { ...oldAssignment, effectiveFrom: previous.effectiveFrom }
          : null,
        {
          ...assignment,
          effectiveFrom: from,
          identityChanged:
            (previous?.profile.identity ?? "") !== profile.identity,
        },
      ),
    );
  }
  await tx
    .insert(ecsManpower)
    .values(people)
    .onConflictDoUpdate({
      target: ecsManpower.staffId,
      set: {
        profile: sql`excluded.profile`,
        effectiveFrom: sql`excluded.effective_from`,
        version: sql`excluded.version`,
      },
    });
  if (ending.length) {
    await tx
      .update(ecsAssignments)
      .set({ until: effectiveFrom })
      .where(
        and(
          inArray(ecsAssignments.staffId, ending),
          isNull(ecsAssignments.until),
          eq(ecsAssignments.superseded, false),
          lt(ecsAssignments.from, effectiveFrom),
        ),
      );
  }
  if (superseding.length) {
    await tx
      .update(ecsAssignments)
      .set({ superseded: true })
      .where(
        and(
          inArray(ecsAssignments.staffId, superseding),
          eq(ecsAssignments.from, effectiveFrom),
          eq(ecsAssignments.superseded, false),
        ),
      );
  }
  if (assignments.length) await tx.insert(ecsAssignments).values(assignments);
  await tx.insert(ecsAudit).values(logs);
}

function prepareImport(
  batch: Batch,
  existing: MasterRecord[],
  actorId: number,
) {
  const byId = new Map(existing.map((row) => [row.profile.staffId, row]));
  const staffIds = batch.rows.map(
    ({ values }) => code.safeParse(values.staffId).data,
  );
  const frequency = new Map<string, number>();
  for (const id of staffIds)
    if (id) frequency.set(id, (frequency.get(id) ?? 0) + 1);
  const counts: ImportPreview["counts"] = {
    new: 0,
    updated: 0,
    unchanged: 0,
    duplicate: 0,
    invalid: 0,
  };
  const updates: PersonChange[] = [];
  const rows = batch.rows.map(({ row, values }, index) => {
    const staffId = staffIds[index] ?? "";
    const previous = byId.get(staffId);
    const missing = requiredMasterFields.filter(
      (field) => !values[field]?.trim(),
    );
    const result = manpowerSchema.safeParse({
      ...previous?.profile,
      ...values,
    });
    let kind: ImportKind;
    let detail = "";
    if ((frequency.get(staffId) ?? 0) > 1) {
      kind = "duplicate";
      detail = "Staff ID appears more than once in this file";
    } else if (missing.length) {
      kind = "invalid";
      detail = `Missing ${missing.map((field) => masterFields[field]).join(", ")}`;
    } else if (!result.success) {
      kind = "invalid";
      detail = result.error.issues
        .map((issue) => {
          const field = issue.path[0] as keyof typeof masterFields;
          return `${masterFields[field]} — ${issue.message}`;
        })
        .join("; ");
    } else {
      const profile = {
        ...result.data,
        projectCode: previous?.profile.projectCode ?? "",
      };
      const changedFields = previous
        ? masterFieldKeys.filter(
            (field) => previous.profile[field] !== profile[field],
          )
        : [];
      if (previous && changedFields.length === 0) {
        kind = "unchanged";
      } else if (previous && batch.effectiveFrom < previous.effectiveFrom) {
        kind = "invalid";
        detail = `Effective date precedes the latest record (${previous.effectiveFrom})`;
      } else {
        kind = previous ? "updated" : "new";
        updates.push({ profile, previous });
        if (previous) {
          detail = `Changes ${changedFields
            .map((field) =>
              field === "contractNumber"
                ? `${masterFields[field]} (previously ${previous.profile.contractNumber})`
                : masterFields[field],
            )
            .join(", ")}`;
        }
      }
    }
    counts[kind]++;
    return {
      row,
      staffId,
      fullName: String(values.fullName ?? ""),
      contractNumber:
        result.data?.contractNumber ?? String(values.contractNumber ?? ""),
      kind,
      detail,
    };
  });
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        actorId,
        effectiveFrom: batch.effectiveFrom,
        rows: batch.rows,
        versions: staffIds.map((id) => id && byId.get(id)?.version),
      }),
    )
    .digest("hex");
  return { rows, counts, fingerprint, updates };
}

router.use("/manpower", requirePayrollOperator);
router.use("/import", requirePayrollOperator, json({ limit: "16mb" }));
router.get("/manpower", async (_req, res) => {
  res.json(
    await db.select().from(ecsManpower).orderBy(asc(ecsManpower.staffId)),
  );
});

router.put("/manpower/:staffId", async (req, res) => {
  const staffId = code.parse(req.params.staffId);
  const input = z
    .object({
      profile: manpowerSchema,
      effectiveFrom: effectiveDate,
      version: z.number().int().positive().nullable(),
    })
    .parse(req.body);
  if (staffId !== input.profile.staffId)
    throw new PayrollError(400, "Staff ID is the record identifier.");
  await db.transaction(async (tx) => {
    await lockMaster(tx);
    const [previous] = await tx
      .select()
      .from(ecsManpower)
      .where(eq(ecsManpower.staffId, staffId));
    if ((previous?.version ?? null) !== input.version) {
      throw new PayrollError(
        409,
        "This record has changed or the Staff ID already exists. Refresh and try again.",
      );
    }
    if (previous && input.effectiveFrom < previous.effectiveFrom) {
      throw new PayrollError(
        400,
        `Use an effective date on or after ${previous.effectiveFrom}.`,
      );
    }
    const profile = {
      ...input.profile,
      projectCode: previous?.profile.projectCode ?? "",
    };
    if (!previous || !isDeepStrictEqual(profile, previous.profile)) {
      await savePeople(
        tx,
        req.user!,
        [{ profile, previous }],
        input.effectiveFrom,
      );
    }
  });
  res.sendStatus(204);
});

router.post("/import/:step", async (req, res) => {
  const step = z.enum(["preview", "confirm"]).parse(req.params.step);
  const batch = batchSchema.parse(req.body);
  const ids = [
    ...new Set(
      batch.rows.flatMap(({ values }) => {
        const id = code.safeParse(values.staffId);
        return id.success ? [id.data] : [];
      }),
    ),
  ];
  const actor = req.user!;
  const preview = await db.transaction(async (tx): Promise<ImportPreview> => {
    if (step === "confirm") await lockMaster(tx);
    const existing = ids.length
      ? await tx
          .select()
          .from(ecsManpower)
          .where(inArray(ecsManpower.staffId, ids))
      : [];
    const { rows, counts, fingerprint, updates } = prepareImport(
      batch,
      existing,
      actor.id,
    );
    if (step === "preview") {
      const token = randomUUID();
      const data = {
        token,
        fingerprint,
        expiresAt: new Date(Date.now() + previewLifetime),
      };
      await tx
        .insert(ecsImportPreviews)
        .values({ actorId: actor.id, ...data })
        .onConflictDoUpdate({ target: ecsImportPreviews.actorId, set: data });
      return { rows, counts, token };
    }

    const [saved] = await tx
      .select()
      .from(ecsImportPreviews)
      .where(eq(ecsImportPreviews.actorId, actor.id))
      .for("update");
    if (
      !saved ||
      saved.token !== batch.token ||
      saved.expiresAt.getTime() <= Date.now() ||
      saved.fingerprint !== fingerprint
    ) {
      throw new PayrollError(
        409,
        "The import preview is stale or expired. Run the preview again.",
      );
    }
    if (!updates.length && !counts.unchanged)
      throw new PayrollError(400, "There are no valid records to confirm.");
    for (let offset = 0; offset < updates.length; offset += chunkSize) {
      await savePeople(
        tx,
        actor,
        updates.slice(offset, offset + chunkSize),
        batch.effectiveFrom,
      );
    }
    await audit(
      tx,
      actor,
      "confirm manpower import",
      batch.effectiveFrom,
      null,
      counts,
    );
    await tx
      .delete(ecsImportPreviews)
      .where(eq(ecsImportPreviews.actorId, actor.id));
    return { rows, counts, token: saved.token };
  });
  res.json(preview);
});

export default router;
