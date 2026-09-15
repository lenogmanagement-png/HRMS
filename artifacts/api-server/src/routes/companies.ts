import { Router, type IRouter } from "express";
import { eq, asc, sql } from "drizzle-orm";
import {
  db,
  companiesTable,
  hrmsRecruitmentRequestsTable,
  insertCompanySchema,
} from "@workspace/db";
import { requireModule } from "../middlewares/auth";

const router: IRouter = Router();

/**
 * The company register — the group's legal entities.
 *
 * Reads and writes are gated differently on purpose. Managing the list is a
 * System job and carries that module's gate. **Reading** it is not: the list
 * is a picker on forms owned by other modules — recruitment today, contracts
 * and offer letters next — and gating the read on `system` would leave an HR
 * user with an empty Company dropdown and no way to tell that from "no
 * companies registered". A list of entity names is not sensitive; being unable
 * to fill in a form is a real failure.
 *
 * Writes still pass `enforceViewOnly` from the router root, so a view-only
 * System holder can read the register and not change it.
 */
router.use("/companies", (req, res, next) =>
  req.method === "GET" || req.method === "HEAD"
    ? next()
    : requireModule("system")(req, res, next),
);

/**
 * `?includeInactive=true` for the register screen, which has to show retired
 * entities in order to un-retire them. Everything else — every picker — gets
 * the active ones only, so a retired company cannot be attached to a new
 * record while staying visible on the old ones that already name it.
 */
router.get("/companies", async (req, res): Promise<void> => {
  const includeInactive = req.query["includeInactive"] === "true";
  const rows = await db
    .select()
    .from(companiesTable)
    .orderBy(asc(companiesTable.sortOrder), asc(companiesTable.name));
  res.json(includeInactive ? rows : rows.filter((r) => r.active === 1));
});

router.post("/companies", async (req, res): Promise<void> => {
  const parsed = insertCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [row] = await db
      .insert(companiesTable)
      .values(parsed.data)
      .returning();
    res.status(201).json(row);
  } catch (err: any) {
    // The name is unique, and "that company is already registered" is a far
    // more useful answer than a raw constraint violation in a toast.
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "A company with that name already exists." });
      return;
    }
    throw err;
  }
});

router.patch("/companies/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(companiesTable)
    .where(eq(companiesTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Company not found" });
    return;
  }
  // Merged before validating, so a partial update still passes full-record
  // validation — the convention every PATCH in this codebase follows.
  const parsed = insertCompanySchema.safeParse({ ...existing, ...req.body });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [row] = await db
      .update(companiesTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(companiesTable.id, id))
      .returning();
    res.json(row);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "A company with that name already exists." });
      return;
    }
    throw err;
  }
});

/**
 * Delete only while nothing points at the row — otherwise retire it.
 *
 * A company that has been used is part of the history of every record naming
 * it, and `hrms_departments` sets the precedent: retire, never remove. But a
 * register somebody has just typed into will collect typos on its first day,
 * and forcing those to live on as permanently-retired rows is its own mess. So
 * the rule is "delete a company nothing has used yet, retire one that has
 * been", and the refusal says which records are in the way rather than
 * surfacing a foreign-key error.
 */
router.delete("/companies/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [{ count } = { count: 0 }] = (await db.execute(sql`
    SELECT count(*)::int AS count
    FROM hrms_recruitment_requests WHERE company_id = ${id}
  `)).rows as { count: number }[];
  if (count > 0) {
    res.status(409).json({
      error:
        `${count} recruitment request${count === 1 ? "" : "s"} name this company, so it cannot be deleted. ` +
        `Set it inactive instead — it stays on those records and drops out of the picker for new ones.`,
    });
    return;
  }
  const [row] = await db
    .delete(companiesTable)
    .where(eq(companiesTable.id, id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Company not found" });
    return;
  }
  res.json({ ok: true });
});

export default router;
