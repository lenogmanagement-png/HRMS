import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Router, json } from "express";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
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
  positiveId,
  requiredMasterFields,
  type ImportKind,
  type ImportPreview,
  type Manpower,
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
  (value) => !value.startsWith("0000-"),
  "Enter an effective date with a year from 0001 to 9999",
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
type StoredManpower = typeof ecsManpower.$inferSelect;

function assignmentProfile(profile: StoredManpower["profile"]) {
  const { identity, removedOn, ...assignment } = profile;
  return assignment;
}

type PersonChange = { profile: Manpower; previous?: StoredManpower };
const chunkSize = 500;
const previewLifetime = 30 * 60 * 1000;

export async function savePeople(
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
    const removedOn = previous?.profile.removedOn;
    const changed =
      !previous || removedOn || !isDeepStrictEqual(assignment, oldAssignment);
    const { staffId, contractNumber } = profile;
    const from = changed ? effectiveFrom : previous!.effectiveFrom;
    const version = (previous?.version ?? 0) + 1;
    people.push({ staffId, profile, effectiveFrom: from, version });
    if (changed) {
      if (previous && !removedOn) {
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
        removedOn
          ? "restore manpower"
          : previous
            ? "amend manpower"
            : "add manpower",
        staffId,
        previous
          ? {
              ...oldAssignment,
              effectiveFrom: previous.effectiveFrom,
              removedOn,
            }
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
  existing: StoredManpower[],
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
    } else if (previous?.profile.removedOn) {
      kind = "invalid";
      detail =
        "This Staff ID was removed from the Master List. Use Add manpower to restore it.";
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
    await db
      .select()
      .from(ecsManpower)
      .where(sql`${ecsManpower.profile}->>'removedOn' IS NULL`)
      .orderBy(asc(ecsManpower.staffId)),
  );
});

router.post(
  "/manpower/effective-date",
  json({ limit: "8mb" }),
  async (req, res) => {
    const { effectiveFrom, records } = z
      .object({
        effectiveFrom: effectiveDate,
        records: z
          .array(z.object({ staffId: code, version: positiveId }))
          .min(1)
          .max(5000),
      })
      .parse(req.body);
    const ids = records.map(({ staffId }) => staffId);
    if (new Set(ids).size !== ids.length)
      throw new PayrollError(400, "Select each Staff ID once.");

    const updated = await db.transaction(async (tx) => {
      await lockMaster(tx);
      const people = await tx
        .select()
        .from(ecsManpower)
        .where(inArray(ecsManpower.staffId, ids));
      const byId = new Map(people.map((person) => [person.staffId, person]));
      for (const { staffId, version } of records) {
        const person = byId.get(staffId);
        if (person?.version !== version || person.profile.removedOn)
          throw new PayrollError(
            409,
            `${staffId} has changed. Refresh the Master List and try again.`,
          );
      }
      const changes = people.filter(
        (person) => person.effectiveFrom !== effectiveFrom,
      );
      if (!changes.length) return 0;

      await requireAssignmentRevisions(tx);
      const assignmentHistory = await tx
        .select()
        .from(ecsAssignments)
        .where(
          and(
            inArray(
              ecsAssignments.staffId,
              changes.map(({ staffId }) => staffId),
            ),
            eq(ecsAssignments.superseded, false),
          ),
        )
        .orderBy(desc(ecsAssignments.from));
      type Assignment = typeof ecsAssignments.$inferSelect;
      const historyByStaffId = new Map<string, Assignment[]>();
      for (const assignment of assignmentHistory) {
        const history = historyByStaffId.get(assignment.staffId) ?? [];
        history.push(assignment);
        historyByStaffId.set(assignment.staffId, history);
      }

      for (let offset = 0; offset < changes.length; offset += chunkSize) {
        const chunk = changes.slice(offset, offset + chunkSize);
        const archived: Assignment[] = [];
        const revised: (typeof ecsAssignments.$inferInsert)[] = [];
        const logs: (typeof ecsAudit.$inferInsert)[] = [];
        for (const person of chunk) {
          const { staffId, profile, version } = person;
          const [current, ...previous] = historyByStaffId.get(staffId) ?? [];
          if (
            !current ||
            current.until !== null ||
            current.from !== person.effectiveFrom ||
            current.contractNumber !== profile.contractNumber
          )
            throw new PayrollError(
              409,
              `${staffId} has inconsistent assignment dates. Check the assignment history before changing the effective date.`,
            );
          const affectedAssignments = [];
          for (const [index, assignment] of previous.entries()) {
            const displaced = assignment.from >= effectiveFrom;
            const adjustEnd =
              assignment.until === null ||
              assignment.until > effectiveFrom ||
              (index === 0 && assignment.until === current.from);
            if (!displaced && !adjustEnd) continue;
            archived.push(assignment);
            if (!displaced) {
              revised.push({
                ...assignment,
                until: effectiveFrom,
                revision: version + 1,
              });
            }
            affectedAssignments.push({
              contractNumber: assignment.contractNumber,
              effectiveFrom: assignment.from,
              previousEnd: assignment.until,
              ...(displaced
                ? { superseded: true }
                : { effectiveUntil: effectiveFrom }),
            });
          }
          archived.push(current);
          revised.push({
            ...current,
            from: effectiveFrom,
            revision: version + 1,
          });
          logs.push(
            auditRecord(
              req.user!,
              "change manpower effective date",
              staffId,
              {
                contractNumber: profile.contractNumber,
                effectiveFrom: current.from,
              },
              {
                contractNumber: profile.contractNumber,
                effectiveFrom,
                ...(affectedAssignments.length ? { affectedAssignments } : {}),
              },
            ),
          );
        }
        // Keep the original ranges as superseded revisions, including the end
        // date of an adjacent assignment when its boundary moves.
        for (let start = 0; start < archived.length; start += chunkSize) {
          const keys = archived
            .slice(start, start + chunkSize)
            .map(({ staffId, from }) => sql`(${staffId}::text, ${from}::date)`);
          await tx
            .update(ecsAssignments)
            .set({ superseded: true })
            .where(
              and(
                eq(ecsAssignments.superseded, false),
                sql`(${ecsAssignments.staffId}, ${ecsAssignments.from}) IN (${sql.join(keys, sql`, `)})`,
              ),
            );
        }
        for (let start = 0; start < revised.length; start += chunkSize)
          await tx
            .insert(ecsAssignments)
            .values(revised.slice(start, start + chunkSize));
        await tx
          .update(ecsManpower)
          .set({ effectiveFrom, version: sql`${ecsManpower.version} + 1` })
          .where(
            inArray(
              ecsManpower.staffId,
              chunk.map(({ staffId }) => staffId),
            ),
          );
        await tx.insert(ecsAudit).values(logs);
      }
      return changes.length;
    });
    res.json({ updated });
  },
);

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
    const removedOn = previous?.profile.removedOn;
    const expectedVersion = removedOn ? null : (previous?.version ?? null);
    if (expectedVersion !== input.version) {
      throw new PayrollError(
        409,
        "This record has changed or the Staff ID already exists. Refresh and try again.",
      );
    }
    const earliest = removedOn ?? previous?.effectiveFrom;
    if (earliest && input.effectiveFrom < earliest) {
      throw new PayrollError(
        400,
        `Use an effective date on or after ${earliest}.`,
      );
    }
    const profile = {
      ...input.profile,
      projectCode: previous?.profile.projectCode ?? "",
    };
    if (
      !previous ||
      removedOn ||
      !isDeepStrictEqual(profile, previous.profile)
    ) {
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

router.delete("/manpower/:staffId", async (req, res) => {
  const staffId = code.parse(req.params.staffId);
  const { version } = z.object({ version: positiveId }).parse(req.body);
  await db.transaction(async (tx) => {
    await lockMaster(tx);
    const [person] = await tx
      .select()
      .from(ecsManpower)
      .where(eq(ecsManpower.staffId, staffId));
    if (!person || person.profile.removedOn)
      throw new PayrollError(
        404,
        "This Staff ID is no longer in the Master List.",
      );
    if (person.version !== version)
      throw new PayrollError(
        409,
        "This record has changed. Refresh the Master List before deleting.",
      );

    await requireAssignmentRevisions(tx);
    const removedOn = malaysiaToday();
    const liveAssignments = and(
      eq(ecsAssignments.staffId, staffId),
      eq(ecsAssignments.superseded, false),
    );
    const [current] = await tx
      .select({ contractNumber: ecsAssignments.contractNumber })
      .from(ecsAssignments)
      .where(
        and(
          liveAssignments,
          eq(ecsAssignments.from, person.effectiveFrom),
          eq(ecsAssignments.contractNumber, person.profile.contractNumber),
          isNull(ecsAssignments.until),
        ),
      );
    if (!current)
      throw new PayrollError(
        409,
        "The current assignment could not be found. Check the assignment history before deleting.",
      );

    await tx
      .update(ecsAssignments)
      .set({ until: removedOn })
      .where(
        and(
          liveAssignments,
          lt(ecsAssignments.from, removedOn),
          or(isNull(ecsAssignments.until), gt(ecsAssignments.until, removedOn)),
        ),
      );
    await tx
      .update(ecsAssignments)
      .set({ superseded: true })
      .where(and(liveAssignments, gte(ecsAssignments.from, removedOn)));
    await tx
      .update(ecsManpower)
      .set({ profile: { ...person.profile, removedOn }, version: version + 1 })
      .where(eq(ecsManpower.staffId, staffId));
    await audit(
      tx,
      req.user!,
      "remove manpower from master list",
      staffId,
      {
        contractNumber: current.contractNumber,
        effectiveFrom: person.effectiveFrom,
      },
      { removedOn },
    );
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
