import { Router, type IRouter } from "express";
import { eq, desc } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  requireAuth,
  requireSuperAdmin,
  MODULE_KEYS,
  USER_ROLES,
} from "../middlewares/auth";

const router: IRouter = Router();

function toPublicUser<
  T extends { passwordHash: string; passwordResetToken?: string | null },
>(user: T) {
  // The reset token is a credential in its own right — it never leaves
  // the one response that mints it.
  const { passwordHash, passwordResetToken, ...rest } = user;
  return rest;
}

// Every route below requires an approved, authenticated super admin.
router.use("/admin/users", requireAuth, requireSuperAdmin);

router.get("/admin/users", async (req, res): Promise<void> => {
  const statusFilter =
    typeof req.query.status === "string" ? req.query.status : undefined;

  const rows = await db
    .select()
    .from(usersTable)
    .orderBy(desc(usersTable.createdAt));
  const filtered = statusFilter
    ? rows.filter((u) => u.status === statusFilter)
    : rows;

  res.json(filtered.map(toPublicUser));
});

router.patch("/admin/users/:id/approve", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const [updated] = await db
    .update(usersTable)
    .set({
      status: "approved",
      approvedBy: req.user!.id,
      approvedAt: new Date(),
      updatedBy: req.user!.id,
    })
    .where(eq(usersTable.id, id))
    .returning();

  res.json(toPublicUser(updated));
});

router.patch("/admin/users/:id/reject", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (existing.role === "super_admin") {
    res.status(400).json({ error: "Cannot reject a super admin" });
    return;
  }

  const [updated] = await db
    .update(usersTable)
    .set({
      status: "rejected",
      approvedBy: req.user!.id,
      approvedAt: new Date(),
      updatedBy: req.user!.id,
    })
    .where(eq(usersTable.id, id))
    .returning();

  res.json(toPublicUser(updated));
});

// Set which modules a user can access. Passing an empty array explicitly
// restricts them to none of the three grantable modules; this is also the
// action that "activates" management for a user whose moduleAccess was
// previously null (full access by default, unmanaged).
router.patch(
  "/admin/users/:id/module-access",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid user id" });
      return;
    }

    const [existing] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (existing.role === "super_admin") {
      res
        .status(400)
        .json({ error: "Super admins already have access to every module" });
      return;
    }
    const existingViewOnly = existing.moduleViewOnly ?? [];

    const raw = req.body?.moduleAccess;
    if (!Array.isArray(raw) || !raw.every((m) => typeof m === "string")) {
      res
        .status(400)
        .json({ error: "moduleAccess must be an array of module keys" });
      return;
    }
    // Derived from MODULE_KEYS rather than repeated here — this list had
    // already drifted out of sync once, which silently dropped grants for
    // any module added after it was written.
    const valid = new Set<string>(MODULE_KEYS);
    const moduleAccess = raw.filter((m) => valid.has(m));

    /**
     * Which of those grants are read-only.
     *
     * Optional: a caller that sends only `moduleAccess` — an older client, or
     * a script — keeps whatever was already set rather than silently clearing
     * every view-only mark on the account.
     *
     * Intersected with `moduleAccess`, so the two arrays cannot disagree: a
     * module marked read-only but not granted is dropped rather than stored as
     * a rule about a module the user cannot reach.
     */
    const rawViewOnly = req.body?.moduleViewOnly;
    let moduleViewOnly = existingViewOnly;
    if (rawViewOnly !== undefined) {
      if (
        !Array.isArray(rawViewOnly) ||
        !rawViewOnly.every((m) => typeof m === "string")
      ) {
        res
          .status(400)
          .json({ error: "moduleViewOnly must be an array of module keys" });
        return;
      }
      const granted = new Set(moduleAccess);
      moduleViewOnly = rawViewOnly.filter((m) => granted.has(m));
    }

    const [updated] = await db
      .update(usersTable)
      .set({ moduleAccess, moduleViewOnly, updatedBy: req.user!.id })
      .where(eq(usersTable.id, id))
      .returning();

    res.json(toPublicUser(updated));
  },
);

// Set a user's role: "user", "hr_super_admin" (HRMS control plus salary-band
// visibility), "hse_super_admin" (HSE control plus deleting UAUC reports),
// "dc_super_admin" (Contract Management, with every super-admin action inside
// it) or "super_admin". No departmental role reaches outside its own module —
// see USER_ROLES.
// Self-demotion is blocked so a super admin can't accidentally lock everyone
// (including themselves) out of the Admin module.
router.patch("/admin/users/:id/role", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const role = req.body?.role;
  if (!USER_ROLES.includes(role)) {
    res
      .status(400)
      .json({ error: `role must be one of: ${USER_ROLES.join(", ")}` });
    return;
  }

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (req.user && req.user.id === id && role !== "super_admin") {
    res
      .status(400)
      .json({ error: "You can't remove your own super admin access." });
    return;
  }

  // Promoting to super admin means full access to every module by
  // definition — clear any prior module-access restriction so it doesn't
  // linger, unused, in case they're ever demoted back later. Deliberately not
  // done for dc_super_admin: that role owns Contract Management and nothing
  // else, so whatever else they were granted still has to be honoured.
  const [updated] = await db
    .update(usersTable)
    .set({
      role,
      moduleAccess: role === "super_admin" ? null : existing.moduleAccess,
      // Promoting to super admin clears the read-only marks as well as the
      // grants — leaving them would be a rule about a role that ignores it,
      // waiting to take effect if the account is ever demoted again.
      moduleViewOnly: role === "super_admin" ? null : existing.moduleViewOnly,
      updatedBy: req.user!.id,
    })
    .where(eq(usersTable.id, id))
    .returning();

  res.json(toPublicUser(updated));
});

// Set a user's Position/Title — free text, shown on the grouped directory card.
router.patch("/admin/users/:id/position", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const position =
    typeof req.body?.position === "string" ? req.body.position.trim() : "";

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const [updated] = await db
    .update(usersTable)
    .set({ position: position || null, updatedBy: req.user!.id })
    .where(eq(usersTable.id, id))
    .returning();

  res.json(toPublicUser(updated));
});

// Deletes the user entirely, not just marks them rejected. This is the
// only way to free up their email for a fresh registration attempt —
// email has a unique constraint, so a rejected-but-not-deleted row still
// blocks that same address from registering again.
router.delete("/admin/users/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }
  if (id === req.user!.id) {
    res.status(400).json({ error: "You can't delete your own account." });
    return;
  }

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  await db.delete(usersTable).where(eq(usersTable.id, id));
  res.status(204).end();
});

export default router;
