import { Router, type IRouter } from "express";
import { and, asc, desc, eq, sql, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  externalContractsTable as contracts,
  externalContractPlacementsTable as contractPlacements,
  documentSubmissionsTable as submissions,
  externalManpowerEventsTable as manpowerEvents,
  externalManpowerTable as manpower,
  projectLocationsTable as locations,
} from "@workspace/db";
import {
  defaultSubmissionMonths,
  submissionMonthSchema,
  submissionStatusSchema,
  submissionMonths,
  submissionApplicable,
  externalManpowerInputSchema,
  projectLocationInputSchema,
  terminateInputSchema,
  editTerminationInputSchema,
  undoTerminationInputSchema,
  rehireInputSchema,
  deleteManpowerInputSchema,
  lastWorkingDayProblem,
  manpowerStatus,
  todayMyt,
  type ExternalManpowerInput,
} from "@workspace/db/external-manpower";
import { recordManpowerEvent, terminationSnapshot } from "../lib/manpowerEvents";
import { requireModule } from "../middlewares/auth";
import {
  enqueueManpowerDelete,
  enqueueManpowerUpserts,
  kickOdosSync,
  odosSyncStatus,
} from "../lib/odosSync";
import { cachedReady, tablesReady } from "../lib/schemaReady";

// External Administration, inside the HR Administration module: the external
// manpower master table and the project locations people are attached to.
// Every change to a person is queued for ODOS in the same transaction (see
// lib/odosSync).
const router: IRouter = Router();
const base = "/hr-administration/external";
const idSchema = z.coerce.number().int().positive().max(2147483647);
const versionSchema = z.number().int().positive();
const pgCode = (error: unknown) =>
  (error as { cause?: { code?: string } }).cause?.code;
const STALE_ERROR =
  "This record changed or was removed. Refresh and try again.";

router.use(
  base,
  requireModule("hr-administration"),
  async (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    const ready = await tablesReady(
      "external_manpower",
      "project_locations",
      "odos_sync_outbox",
      // The termination migration (20261214) adds this table and the
      // termination columns together.
      "external_manpower_events",
    );
    if (!ready) {
      res.status(503).json({
        error:
          "Manpower database storage is not ready yet. Contact your system administrator to complete setup.",
      });
      return;
    }
    next();
  },
);

// Postgres numeric columns take strings; keep the cents exact.
function toRow(input: ExternalManpowerInput) {
  return {
    ...input,
    basicSalary: input.basicSalary.toFixed(2),
    basicEpf: input.basicEpf.toFixed(2),
    basicSocso: input.basicSocso.toFixed(2),
    basicEis: input.basicEis.toFixed(2),
    otherAllowances: input.otherAllowances.toFixed(2),
  };
}

async function locationExists(id: number | null) {
  if (id == null) return true;
  const rows = await db
    .select({ id: locations.id })
    .from(locations)
    .where(eq(locations.id, id));
  return rows.length > 0;
}

router.get(base, async (_req, res) => {
  const [people, places] = await Promise.all([
    db.select().from(manpower).orderBy(asc(manpower.name)),
    db.select().from(locations).orderBy(asc(locations.name)),
  ]);
  res.json({ manpower: people, locations: places });
  // This server can sleep between requests, so retries also ride on visits.
  kickOdosSync();
});

// Whether ODOS is receiving. The error text is for super admins only: it can
// quote ODOS's own responses.
router.get(`${base}/odos-sync`, async (req, res) => {
  const status = await odosSyncStatus();
  const admin = req.user!.role === "super_admin";
  res.json({
    ...status,
    configError: admin ? status.configError : null,
    lastError: admin ? status.lastError : null,
  });
});

// Tracker responses deliberately contain only the identity and contract fields.
router.use(`${base}/document-submissions`, async (_req, res, next) => {
  const ready = await cachedReady("document-submissions", async () => {
    const r = await db.execute(
      sql`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='external_document_submissions' AND column_name='status') AND to_regclass('external_contracts') IS NOT NULL AND to_regclass('external_contract_placements') IS NOT NULL AS ready`,
    );
    return r.rows[0]?.ready === true;
  });
  if (!ready) {
    res.status(503).json({
      error:
        "Document tracker storage is not ready. Run the External Administration migration.",
    });
    return;
  }
  next();
});
router.get(`${base}/document-submissions`, async (req, res) => {
  const from = submissionMonthSchema.safeParse(req.query.from);
  const to = submissionMonthSchema.safeParse(req.query.to);
  const months =
    from.success && to.success ? submissionMonths(from.data, to.data) : [];
  if (!months.length) {
    res.status(400).json({
      error:
        "Choose a valid month range of up to 60 months, with From month before or equal to To month.",
    });
    return;
  }
  // Always include last month for the overview, independent of the chosen range.
  const lastMonth = defaultSubmissionMonths().from;
  const [people, contractRows, assignments, receipts] = await Promise.all([
    db
      .select({
        id: manpower.id,
        name: manpower.name,
        contractStartDate: manpower.contractStartDate,
        contractEndDate: manpower.contractEndDate,
        lastWorkingDay: manpower.lastWorkingDay,
      })
      .from(manpower)
      .orderBy(asc(manpower.name)),
    db
      .select({ id: contracts.id, name: contracts.name })
      .from(contracts)
      .orderBy(asc(contracts.name)),
    db
      .select({
        manpowerId: manpower.id,
        contractId: contractPlacements.contractId,
      })
      .from(manpower)
      .innerJoin(
        contractPlacements,
        sql`${contractPlacements.odosManpowerId} = ANY(${manpower.odosManpowerIds})`,
      ),
    db
      .select({
        manpowerId: submissions.manpowerId,
        month: submissions.month,
        status: submissions.status,
        version: submissions.version,
        updatedAt: submissions.updatedAt,
      })
      .from(submissions)
      .where(inArray(submissions.month, [...new Set([...months, lastMonth])])),
  ]);
  const byPerson = new Map<number, Set<number>>();
  for (const assignment of assignments) {
    const ids = byPerson.get(assignment.manpowerId) ?? new Set<number>();
    ids.add(assignment.contractId);
    byPerson.set(assignment.manpowerId, ids);
  }
  res.json({
    manpower: people.map((person) => ({
      ...person,
      contractIds: [...(byPerson.get(person.id) ?? [])].sort((a, b) => a - b),
    })),
    contracts: contractRows,
    submissions: receipts,
  });
});
router.put(`${base}/document-submissions/:id/:month`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const month = submissionMonthSchema.safeParse(req.params.month);
  const input = z
    .object({
      status: submissionStatusSchema,
      version: z.number().int().min(0).max(2147483646),
    })
    .strict()
    .safeParse(req.body);
  if (!id.success || !month.success || !input.success) {
    res
      .status(400)
      .json({ error: "Check the manpower, month and submission status." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    // Serialise against changes to contract dates and deletion as well as receipt writes.
    const [person] = await tx
      .select()
      .from(manpower)
      .where(eq(manpower.id, id.data))
      .for("update");
    if (!person)
      return {
        status: 404,
        error: "This person no longer exists. Refresh the tracker.",
      };
    if (!submissionApplicable(person, month.data))
      return {
        status: 400,
        error: "This month is outside the person's contract dates.",
      };
    const values = {
      status: input.data.status,
      received: input.data.status === "Approved",
      updatedBy: req.user!.id,
      updatedAt: new Date(),
    };
    const rows =
      input.data.version === 0
        ? await tx
            .insert(submissions)
            .values({ ...values, manpowerId: id.data, month: month.data })
            .onConflictDoNothing()
            .returning()
        : await tx
            .update(submissions)
            .set({ ...values, version: input.data.version + 1 })
            .where(
              and(
                eq(submissions.manpowerId, id.data),
                eq(submissions.month, month.data),
                eq(submissions.version, input.data.version),
              ),
            )
            .returning();
    return rows[0]
      ? { status: 200, row: rows[0] }
      : { status: 409, error: STALE_ERROR };
  });
  res.status(result.status).json(result.row ?? { error: result.error });
});

/* ─── Manpower ─────────────────────────────────────────────────────────────── */

/** IC or passport reduced to letters and digits, as ODOS links by it. */
const icKey = (ic: string) => {
  const key = ic.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return key.length >= 6 ? key : null;
};

router.post(`${base}/manpower`, async (req, res) => {
  const parsed = externalManpowerInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  if (!(await locationExists(parsed.data.projectLocationId))) {
    res.status(400).json({ error: "Select an existing project location." });
    return;
  }
  // Two records with one IC stop ODOS linking either of them, and a person
  // coming back should be rehired, keeping their history. Warn; the screen
  // can still add on purpose (e.g. a shared placeholder IC).
  const key = icKey(parsed.data.icNumber);
  if (key && req.query.allowDuplicateIc !== "1") {
    const [match] = await db
      .select({
        id: manpower.id,
        name: manpower.name,
        lastWorkingDay: manpower.lastWorkingDay,
      })
      .from(manpower)
      .where(
        sql`regexp_replace(upper(${manpower.icNumber}), '[^0-9A-Z]', '', 'g') = ${key}`,
      )
      .limit(1);
    if (match) {
      const terminated = manpowerStatus(match) !== "Active";
      res.status(409).json({
        code: terminated ? "rehire_instead" : "duplicate_ic",
        matchId: match.id,
        error: terminated
          ? `${match.name} has this IC and was terminated (last working day ${match.lastWorkingDay}). Rehire them to keep their history, instead of adding a new record.`
          : `${match.name} already has this IC number. Two records with one IC stop ODOS from linking either of them.`,
      });
      return;
    }
  }
  const row = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(manpower)
      .values({
        ...toRow(parsed.data),
        createdBy: req.user!.id,
        updatedBy: req.user!.id,
      })
      .returning();
    await enqueueManpowerUpserts(tx, [row.id]);
    return row;
  });
  res.status(201).json(row);
  kickOdosSync(true);
});

router.put(`${base}/manpower/:id`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const version = versionSchema.safeParse(req.body?.version);
  const parsed = externalManpowerInputSchema.safeParse(req.body?.input);
  if (!id.success || !version.success) {
    res.status(400).json({ error: "Check the record and version." });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  if (!(await locationExists(parsed.data.projectLocationId))) {
    res.status(400).json({ error: "Select an existing project location." });
    return;
  }
  const row = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(manpower)
      .set({
        ...toRow(parsed.data),
        version: version.data + 1,
        updatedBy: req.user!.id,
        updatedAt: new Date(),
      })
      .where(and(eq(manpower.id, id.data), eq(manpower.version, version.data)))
      .returning();
    if (row) await enqueueManpowerUpserts(tx, [row.id]);
    return row;
  });
  if (!row) {
    res.status(409).json({ error: STALE_ERROR });
    return;
  }
  res.json(row);
  kickOdosSync(true);
});

/*
 * Delete is for records created by mistake (Jason, 2026-12-14). Anyone who
 * worked is terminated instead, which keeps the record, the monthly document
 * history and ODOS's placements. So: super admins only, a reason, and never
 * a person with document history or a termination on record.
 */
router.delete(`${base}/manpower/:id`, async (req, res) => {
  if (req.user!.role !== "super_admin") {
    res.status(403).json({
      error: "Only a super admin can delete a record. Terminate the person instead.",
    });
    return;
  }
  const id = idSchema.safeParse(req.params.id);
  const input = deleteManpowerInputSchema.safeParse(req.body);
  if (!id.success || !input.success) {
    res.status(400).json({
      error: input.success
        ? "Check the record and version."
        : z.prettifyError(input.error),
    });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [person] = await tx
      .select()
      .from(manpower)
      .where(and(eq(manpower.id, id.data), eq(manpower.version, input.data.version)))
      .for("update");
    if (!person) return { status: 409, error: STALE_ERROR };
    const [history] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(submissions)
      .where(eq(submissions.manpowerId, person.id));
    const [events] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(manpowerEvents)
      .where(eq(manpowerEvents.manpowerId, person.id));
    if (person.lastWorkingDay || events.n > 0)
      return {
        status: 409,
        error: "This person has a termination on record. Records with history are kept.",
      };
    if (history.n > 0)
      return {
        status: 409,
        error: "This person has monthly document history. Terminate them instead of deleting.",
      };
    await tx.delete(manpower).where(eq(manpower.id, person.id));
    await recordManpowerEvent(tx, {
      manpowerId: person.id,
      personName: person.name,
      action: "deleted",
      reason: input.data.reason,
      before: { ...terminationSnapshot(person), icNumber: person.icNumber, position: person.position },
      actor: req.user!,
    });
    await enqueueManpowerDelete(tx, person.id);
    return { status: 204 };
  });
  if (result.status !== 204) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(204).end();
  kickOdosSync(true);
});

/* ─── Termination ──────────────────────────────────────────────────────────
   Terminate (one or many), correct, undo and rehire. Each writes the record,
   one history line per person and an ODOS upsert in one transaction. Rules
   are in lib/db/src/external-manpower.ts. */

type PersonRow = typeof manpower.$inferSelect;
const terminationFields = (p: PersonRow) => terminationSnapshot(p);

router.post(`${base}/manpower/terminate`, async (req, res) => {
  const parsed = terminateInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const input = parsed.data;
  const ids = [...new Set(input.people.map((p) => p.id))];
  if (ids.length !== input.people.length) {
    res.status(400).json({ error: "A person is listed twice." });
    return;
  }
  const version = new Map(input.people.map((p) => [p.id, p.version]));
  const today = todayMyt();
  const result = await db.transaction(async (tx) => {
    const people = await tx
      .select()
      .from(manpower)
      .where(inArray(manpower.id, ids))
      .orderBy(asc(manpower.id))
      .for("update");
    if (
      people.length !== ids.length ||
      people.some((p) => p.version !== version.get(p.id))
    )
      return { status: 409, error: STALE_ERROR };
    // All or nothing: one problem stops the whole batch, so a bulk
    // termination never half happens.
    const problems = people.flatMap((p) => {
      if (p.lastWorkingDay)
        return [`${p.name} is already terminated (last working day ${p.lastWorkingDay}). Edit that termination instead.`];
      const problem = lastWorkingDayProblem(p, input.lastWorkingDay, today);
      return problem ? [problem] : [];
    });
    if (problems.length) return { status: 400, error: problems.join("\n") };
    const now = new Date();
    const rows = await tx
      .update(manpower)
      .set({
        lastWorkingDay: input.lastWorkingDay,
        terminationReason: input.reason,
        terminationNote: input.note,
        terminatedBy: req.user!.id,
        terminatedAt: now,
        version: sql`${manpower.version} + 1`,
        updatedBy: req.user!.id,
        updatedAt: now,
      })
      .where(inArray(manpower.id, ids))
      .returning();
    const before = new Map(people.map((p) => [p.id, p]));
    for (const row of rows)
      await recordManpowerEvent(tx, {
        manpowerId: row.id,
        personName: row.name,
        action: "terminated",
        reason: input.reason,
        note: input.note,
        before: terminationFields(before.get(row.id)!),
        after: terminationFields(row),
        actor: req.user!,
      });
    await enqueueManpowerUpserts(tx, ids);
    return { status: 200, rows };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ manpower: result.rows });
  kickOdosSync(true);
});

/** Loads one person for a change, locked, at the version the screen had. */
async function lockedPerson(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  id: number,
  version: number,
) {
  const [person] = await tx
    .select()
    .from(manpower)
    .where(and(eq(manpower.id, id), eq(manpower.version, version)))
    .for("update");
  return person ?? null;
}

router.put(`${base}/manpower/:id/termination`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = editTerminationInputSchema.safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({
      error: parsed.success ? "Check the record." : z.prettifyError(parsed.error),
    });
    return;
  }
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    const person = await lockedPerson(tx, id.data, input.version);
    if (!person) return { status: 409, error: STALE_ERROR };
    if (!person.lastWorkingDay)
      return { status: 409, error: `${person.name} is not terminated.` };
    const problem = lastWorkingDayProblem(person, input.lastWorkingDay);
    if (problem) return { status: 400, error: problem };
    const [row] = await tx
      .update(manpower)
      .set({
        lastWorkingDay: input.lastWorkingDay,
        terminationReason: input.reason,
        terminationNote: input.note,
        version: person.version + 1,
        updatedBy: req.user!.id,
        updatedAt: new Date(),
      })
      .where(eq(manpower.id, person.id))
      .returning();
    await recordManpowerEvent(tx, {
      manpowerId: row.id,
      personName: row.name,
      action: "termination_edited",
      reason: input.reason,
      note: input.note,
      before: terminationFields(person),
      after: terminationFields(row),
      actor: req.user!,
    });
    await enqueueManpowerUpserts(tx, [row.id]);
    return { status: 200, row };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.row);
  kickOdosSync(true);
});

router.post(`${base}/manpower/:id/termination/undo`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = undoTerminationInputSchema.safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({
      error: parsed.success ? "Check the record." : z.prettifyError(parsed.error),
    });
    return;
  }
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    const person = await lockedPerson(tx, id.data, input.version);
    if (!person) return { status: 409, error: STALE_ERROR };
    if (!person.lastWorkingDay)
      return { status: 409, error: `${person.name} is not terminated.` };
    const [row] = await tx
      .update(manpower)
      .set({
        lastWorkingDay: null,
        terminationReason: null,
        terminationNote: "",
        terminatedBy: null,
        terminatedAt: null,
        version: person.version + 1,
        updatedBy: req.user!.id,
        updatedAt: new Date(),
      })
      .where(eq(manpower.id, person.id))
      .returning();
    await recordManpowerEvent(tx, {
      manpowerId: row.id,
      personName: row.name,
      action: "termination_undone",
      reason: input.reason,
      before: terminationFields(person),
      after: terminationFields(row),
      actor: req.user!,
    });
    await enqueueManpowerUpserts(tx, [row.id]);
    return { status: 200, row };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.row);
  kickOdosSync(true);
});

router.post(`${base}/manpower/:id/rehire`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = rehireInputSchema.safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({
      error: parsed.success ? "Check the record." : z.prettifyError(parsed.error),
    });
    return;
  }
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    const person = await lockedPerson(tx, id.data, input.version);
    if (!person) return { status: 409, error: STALE_ERROR };
    if (!person.lastWorkingDay)
      return { status: 409, error: `${person.name} is not terminated, so there is nothing to rehire.` };
    // A new engagement starts after the old one ended. Bringing someone back
    // before their last day is an Undo, not a rehire.
    if (input.startDate <= person.lastWorkingDay)
      return {
        status: 400,
        error: `The new start date must be after the last working day (${person.lastWorkingDay}). To cancel the termination, use Undo instead.`,
      };
    const [row] = await tx
      .update(manpower)
      .set({
        lastWorkingDay: null,
        terminationReason: null,
        terminationNote: "",
        terminatedBy: null,
        terminatedAt: null,
        rehiredOn: input.startDate,
        contractStartDate: input.startDate,
        contractEndDate: input.contractEndDate,
        version: person.version + 1,
        updatedBy: req.user!.id,
        updatedAt: new Date(),
      })
      .where(eq(manpower.id, person.id))
      .returning();
    await recordManpowerEvent(tx, {
      manpowerId: row.id,
      personName: row.name,
      action: "rehired",
      note: input.note,
      before: terminationFields(person),
      after: terminationFields(row),
      actor: req.user!,
    });
    await enqueueManpowerUpserts(tx, [row.id]);
    return { status: 200, row };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.row);
  kickOdosSync(true);
});

router.get(`${base}/manpower/:id/history`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Check the record." });
    return;
  }
  const rows = await db
    .select()
    .from(manpowerEvents)
    .where(eq(manpowerEvents.manpowerId, id.data))
    .orderBy(desc(manpowerEvents.createdAt), desc(manpowerEvents.id));
  res.json(rows);
});

/* ─── Project locations ────────────────────────────────────────────────────── */

const DUPLICATE_LOCATION = "A project location with this name already exists.";

router.post(`${base}/locations`, async (req, res) => {
  const parsed = projectLocationInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  try {
    const [row] = await db.insert(locations).values(parsed.data).returning();
    res.status(201).json(row);
  } catch (error) {
    if (pgCode(error) === "23505") {
      res.status(409).json({ error: DUPLICATE_LOCATION });
      return;
    }
    throw error;
  }
});

router.put(`${base}/locations/:id`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const version = versionSchema.safeParse(req.body?.version);
  const parsed = projectLocationInputSchema.safeParse(req.body?.input);
  if (!id.success || !version.success || !parsed.success) {
    res.status(400).json({ error: "Check the required fields and version." });
    return;
  }
  try {
    const row = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(locations)
        .set({ ...parsed.data, version: version.data + 1 })
        .where(
          and(eq(locations.id, id.data), eq(locations.version, version.data)),
        )
        .returning();
      // ODOS holds the location name on each person, so re-send them all.
      if (row) {
        const attached = await tx
          .select({ id: manpower.id })
          .from(manpower)
          .where(eq(manpower.projectLocationId, row.id));
        await enqueueManpowerUpserts(
          tx,
          attached.map((p) => p.id),
        );
      }
      return row;
    });
    if (!row) {
      res.status(409).json({ error: STALE_ERROR });
      return;
    }
    res.json(row);
    kickOdosSync(true);
  } catch (error) {
    if (pgCode(error) === "23505") {
      res.status(409).json({ error: DUPLICATE_LOCATION });
      return;
    }
    throw error;
  }
});

router.delete(`${base}/locations/:id`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const version = z.coerce
    .number()
    .int()
    .positive()
    .safeParse(req.query.version);
  if (!id.success || !version.success) {
    res.status(400).json({ error: "Check the record and version." });
    return;
  }
  try {
    const rows = await db
      .delete(locations)
      .where(
        and(eq(locations.id, id.data), eq(locations.version, version.data)),
      )
      .returning({ id: locations.id });
    if (!rows[0]) {
      res.status(409).json({ error: STALE_ERROR });
      return;
    }
    res.status(204).end();
  } catch (error) {
    if (pgCode(error) === "23503") {
      res.status(409).json({
        error:
          "Manpower is still attached to this location. Move them to another location first.",
      });
      return;
    }
    throw error;
  }
});

export default router;
