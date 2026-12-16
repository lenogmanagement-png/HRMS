import { confidentialAccess } from "../middlewares/confidentialAccess";
import { NEW_USER_MODULE_ACCESS, NEW_USER_VIEW_ONLY, SSO_ONLY_PASSWORD_HASH } from "../lib/newUser";
import { Router, type IRouter } from "express";
import { and, eq, desc, sql } from "drizzle-orm";
import {
  db,
  usersTable,
  userSignaturesTable,
  USER_DEPARTMENTS,
} from "@workspace/db";
import { z } from "zod/v4";
import { validSignatureImage } from "../lib/signature-image";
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

router.get("/admin/users/:id/signature", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Invalid user ID." });
    return;
  }
  const [signature] = await db
    .select()
    .from(userSignaturesTable)
    .where(eq(userSignaturesTable.userId, id.data));
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ image: signature?.image ?? null });
});
router.patch("/admin/users/:id/signature", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const image = req.body?.image;
  if (!id.success || (image !== null && !validSignatureImage(image))) {
    res
      .status(400)
      .json({
        error: "Upload a PNG or JPEG signature up to 256 KB, or remove it.",
      });
    return;
  }
  const [user] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, id.data));
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  if (image === null)
    await db
      .delete(userSignaturesTable)
      .where(eq(userSignaturesTable.userId, id.data));
  else
    await db
      .insert(userSignaturesTable)
      .values({ userId: id.data, image, updatedBy: req.user!.id })
      .onConflictDoUpdate({
        target: userSignaturesTable.userId,
        set: { image, updatedBy: req.user!.id, updatedAt: new Date() },
      });
  res.json({ image });
});
router.patch("/admin/users/:id/payroll-signing", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const parsed = z
    .object({ isManagement: z.boolean(), isPayrollHr: z.boolean() })
    .strict()
    .safeParse(req.body);
  if (!id.success || !parsed.success) {
    res
      .status(400)
      .json({
        error: "Choose Management approval and HR finalisation permissions.",
      });
    return;
  }
  const [user] = await db
    .update(usersTable)
    .set({ ...parsed.data, updatedBy: req.user!.id })
    .where(eq(usersTable.id, id.data))
    .returning();
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  res.json(toPublicUser(user));
});

// Pre-provision a profile. Lenog still verifies the email and grants sign-in.
router.post(
  "/admin/users",
  confidentialAccess,
  async (req, res): Promise<void> => {
    const result = z
      .strictObject({
        firstName: z.string().trim().min(1).max(100),
        lastName: z.string().trim().min(1).max(100),
        email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
      })
      .safeParse(req.body);
    if (!result.success) {
      res.status(400).json({ error: "Enter a name and valid Lenog email." });
      return;
    }
    const [user] = await db
      .insert(usersTable)
      .values({
        ...result.data,
        companyType: "lenog",
        phone: "",
        passwordHash: SSO_ONLY_PASSWORD_HASH,
        status: "pending",
        createdBy: req.user!.id,
        moduleAccess: NEW_USER_MODULE_ACCESS,
        moduleViewOnly: NEW_USER_VIEW_ONLY,
      })
      .onConflictDoNothing({ target: usersTable.email })
      .returning();
    if (!user) {
      res
        .status(409)
        .json({
          error: "This email already has a profile. Edit the existing user.",
        });
      return;
    }
    res.status(201).json(toPublicUser(user));
  },
);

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
// removes HRMS; this is also the action that "activates" management for a
// user whose moduleAccess was previously null (full access by default,
// unmanaged).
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
        .json({ error: "Super admins already have HRMS and HR Administration access" });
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

// Set a user's role: "user", "hr_super_admin" (HRMS with edit access, plus
// salary bands, import and permanent delete) or "super_admin". See USER_ROLES.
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
  // linger, unused, in case they're ever demoted back later.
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

const profileUpdate = z
  .strictObject({
    firstName: z.string().trim().min(1, "Enter a first name.").optional(),
    lastName: z.string().trim().optional(),
    position: z.string().trim().nullable().optional(),
    department: z.enum(USER_DEPARTMENTS).nullable().optional(),
  })
  .refine((profile) => Object.keys(profile).length > 0, "Choose a field to update.");

router.patch("/admin/users/:id/profile", async (req, res): Promise<void> => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Invalid user ID." });
    return;
  }
  const parsed = profileUpdate.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }

  const { firstName, lastName, position, department } = parsed.data;
  const [user] = await db
    .update(usersTable)
    .set({
      firstName,
      lastName,
      position: position === undefined ? undefined : position || null,
      nameEditedByAdmin:
        firstName !== undefined || lastName !== undefined ? true : undefined,
      department,
      departmentEditedByAdmin: department === undefined ? undefined : true,
      subDepartment:
        department === undefined
          ? undefined
          : sql`case when ${usersTable.department} is distinct from ${department}
                then null else ${usersTable.subDepartment} end`,
      updatedBy: req.user!.id,
    })
    .where(
      and(
        eq(usersTable.id, id.data),
        department === undefined
          ? undefined
          : eq(usersTable.companyType, "lenog"),
      ),
    )
    .returning();

  if (!user) {
    const [existing] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, id.data));
    if (existing) {
      res
        .status(400)
        .json({ error: "Departments are available for Lenog users." });
      return;
    }
    res.status(404).json({ error: "User not found." });
    return;
  }
  res.json(toPublicUser(user));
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

// Deletes the user entirely, not just marks them rejected. Their Lenog link
// goes with it, so if Lenog still grants them this system, their next sign-in
// starts a fresh account (HRMS view-only). To keep someone out, reject them
// instead, or remove their access in Lenog.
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
