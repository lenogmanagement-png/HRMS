import { Router, type IRouter } from "express";
import { eq, asc } from "drizzle-orm";
import { db, subDepartmentsTable } from "@workspace/db";
import { requireAuth, requireSuperAdmin } from "../middlewares/auth";

const router: IRouter = Router();

// Only super admins manage the list (add/remove) — the public list used by
// the registration page lives in auth.ts since that page has no session yet.
router.use("/admin/sub-departments", requireAuth, requireSuperAdmin);

router.get("/admin/sub-departments", async (_req, res): Promise<void> => {
  const rows = await db.select().from(subDepartmentsTable).orderBy(asc(subDepartmentsTable.department), asc(subDepartmentsTable.name));
  res.json(rows);
});

router.post("/admin/sub-departments", async (req, res): Promise<void> => {
  const body = req.body as Record<string, unknown>;
  const department = typeof body.department === "string" ? body.department.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!department || !name) {
    res.status(400).json({ error: "Department and name are both required" });
    return;
  }
  const [row] = await db.insert(subDepartmentsTable).values({ department, name }).returning();
  res.status(201).json(row);
});

router.delete("/admin/sub-departments/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.delete(subDepartmentsTable).where(eq(subDepartmentsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.sendStatus(204);
});

export default router;
