import { createHash, randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, eq, lt, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  hrmsDepartmentsTable,
  hrmsSurveyRoundsTable,
  hrmsSurveyResponsesTable,
  hrmsSurveyImportPreviewsTable,
  calculateNps,
} from "@workspace/db";
import {
  SECTION_QUESTIONS,
  ORIGINAL_QUESTIONS,
  agreementPercentage,
  calculateSurveySections,
} from "@workspace/db/survey-sections";
import { requireModule } from "../middlewares/auth";

const router: IRouter = Router();
router.use("/hrms/survey/import", requireModule("hrms"), (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (
    req.user?.status !== "approved" ||
    !["super_admin", "hr_super_admin"].includes(req.user.role)
  ) {
    res.status(403).json({
      error: "Survey imports are restricted to authorized HR administrators.",
    });
    return;
  }
  next();
});
const questionIds = new Set(SECTION_QUESTIONS.map((q) => q.id));
const rowSchema = z
  .object({
    row: z.number().int().min(2),
    department: z.string().trim().max(200).optional(),
    responseId: z.string().trim().max(200).optional(),
    npsScore: z.number().int().min(0).max(10).nullable(),
    esiScore: z.number().min(0).max(5).nullable(),
    sectionAnswers: z
      .record(z.string(), z.number().min(1).max(5))
      .refine(
        (a) =>
          Object.entries(a).every(
            ([id, v]) =>
              questionIds.has(id) &&
              (!(id.startsWith("enps_q") || /^esi_[abcd]\d+$/.test(id)) ||
                [1, 3, 5].includes(v)),
          ),
        "Unknown section question",
      ),
    comment: z.string().max(50000).optional(),
  })
  .strict()
  .refine((r) => r.responseId, "Provide a stable anonymous Response ID")
  .refine(
    (r) =>
      r.npsScore !== null ||
      r.esiScore !== null ||
      Object.keys(r.sectionAnswers).length > 0,
    "At least one survey rating is required",
  );
type Insert = typeof hrmsSurveyResponsesTable.$inferInsert;
const ttl = 15 * 60_000;
// Durable staging supports previews/confirmations handled by different API instances.
// Staging stores validated values and opaque IDs only; expired stages are purged on import requests.
async function purgeExpired() {
  await db
    .delete(hrmsSurveyImportPreviewsTable)
    .where(lt(hrmsSurveyImportPreviewsTable.expiresAt, new Date()));
}

router.post("/hrms/survey/import/preview", async (req, res): Promise<void> => {
  try {
    const envelope = z
      .object({
        roundId: z.number().int().positive(),
        rows: z.array(z.unknown()).min(1).max(200),
      })
      .strict()
      .safeParse(req.body);
    if (!envelope.success) {
      res.status(400).json({
        error: "Select a survey round and upload 1–200 response rows.",
      });
      return;
    }
    const { roundId, rows } = envelope.data;
    const [round] = await db
      .select()
      .from(hrmsSurveyRoundsTable)
      .where(eq(hrmsSurveyRoundsTable.id, roundId));
    if (!round || round.status !== "open") {
      res.status(400).json({
        error:
          "Select an existing open survey round. Closed and historical rounds are preserved.",
      });
      return;
    }
    const departments = await db.select().from(hrmsDepartmentsTable);
    const departmentLookup = new Map(
      departments.map((d) => [d.name.trim().toLowerCase(), d.id]),
    );
    const existing = await db
      .select({
        employeeId: hrmsSurveyResponsesTable.employeeId,
        importKey: hrmsSurveyResponsesTable.importKey,
      })
      .from(hrmsSurveyResponsesTable)
      .where(eq(hrmsSurveyResponsesTable.roundId, roundId));
    const importKeys = new Set(existing.map((r) => r.importKey));
    const valid: Insert[] = [];
    const issues: {
      row: number;
      status: "invalid" | "duplicate";
      message: string;
    }[] = [];
    let duplicates = 0,
      invalid = 0;
    for (const [index, raw] of rows.entries()) {
      const parsed = rowSchema.safeParse(raw);
      if (!parsed.success) {
        invalid++;
        issues.push({
          row:
            typeof raw === "object" &&
            raw !== null &&
            Number.isInteger((raw as any).row)
              ? (raw as any).row
              : index + 2,
          status: "invalid",
          message: parsed.error.issues
            .map((i) => `${i.path.join(".") || "Response"}: ${i.message}`)
            .join("; "),
        });
        continue;
      }
      const r = parsed.data;
      const departmentId =
        r.department && r.department.toLowerCase() !== "unspecified"
          ? departmentLookup.get(r.department.toLowerCase())
          : null;
      if (departmentId === undefined) {
        invalid++;
        issues.push({
          row: r.row,
          status: "invalid",
          message:
            "Department was not found. Select an existing department or leave historical data Unspecified.",
        });
        continue;
      }
      // Hash source IDs so neither staging nor stored responses disclose their raw value.
      const importKey = r.responseId
        ? createHash("sha256")
            .update(`${roundId}\0${r.responseId}`)
            .digest("hex")
        : null;
      if (importKey && importKeys.has(importKey)) {
        duplicates++;
        issues.push({
          row: r.row,
          status: "duplicate",
          message: "Already recorded in this round or repeated in this file.",
        });
        continue;
      }
      if (importKey) importKeys.add(importKey);
      const esiAnswers = ORIGINAL_QUESTIONS.filter((q) =>
        q.id.startsWith("esi_"),
      ).flatMap((q) =>
        r.sectionAnswers[q.id] === undefined ? [] : [r.sectionAnswers[q.id]],
      );
      const percentage = agreementPercentage(esiAnswers);
      valid.push({
        roundId,
        employeeId: null,
        departmentId: departmentId ?? null,
        importKey,
        npsScore: r.npsScore,
        esiScore:
          percentage !== null
            ? String(percentage / 20)
            : r.esiScore === null
              ? null
              : String(r.esiScore),
        sectionAnswers: r.sectionAnswers,
        comment: r.comment || null,
      });
    }
    await purgeExpired();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(hrmsSurveyImportPreviewsTable)
      .where(eq(hrmsSurveyImportPreviewsTable.userId, req.user!.id));
    if (count >= 20) {
      res.status(429).json({
        error:
          "Too many pending previews. Cancel an unused preview or wait 15 minutes.",
      });
      return;
    }
    const token = randomUUID();
    const expires = Date.now() + ttl;
    await db.insert(hrmsSurveyImportPreviewsTable).values({
      token,
      userId: req.user!.id,
      roundId,
      expiresAt: new Date(expires),
      rows: valid,
      duplicates,
      invalid,
    });
    const nps = calculateNps(
      valid.flatMap((r) => (r.npsScore == null ? [] : [r.npsScore])),
    );
    const esi = valid.flatMap((r) =>
      r.esiScore == null ? [] : [Number(r.esiScore)],
    );
    const esiAnswers = valid.flatMap((r) =>
      Object.entries(r.sectionAnswers ?? {})
        .filter(([id]) => /^esi_[abcd]\d+$/.test(id))
        .map(([, v]) => v),
    );
    res.json({
      esiPercentage: agreementPercentage(esiAnswers),
      token,
      roundId,
      expiresAt: new Date(expires).toISOString(),
      total: rows.length,
      valid: valid.length,
      duplicates,
      invalid,
      issues,
      nps,
      esi: esi.length
        ? Number((esi.reduce((a, b) => a + b, 0) / esi.length).toFixed(2))
        : null,
      sections: calculateSurveySections(
        valid.map((r) => ({
          npsScore: r.npsScore ?? null,
          sectionAnswers: r.sectionAnswers,
        })),
      ),
    });
  } catch {
    res.status(500).json({
      error:
        "Unable to validate the import. No survey responses were imported. Please try again.",
    });
  }
});

router.post("/hrms/survey/import/confirm", async (req, res): Promise<void> => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  try {
    await purgeExpired();
    const outcome = await db.transaction(async (tx) => {
      const [p] = await tx
        .select()
        .from(hrmsSurveyImportPreviewsTable)
        .where(
          and(
            eq(hrmsSurveyImportPreviewsTable.token, token),
            eq(hrmsSurveyImportPreviewsTable.userId, req.user!.id),
          ),
        )
        .for("update");
      if (!p || p.expiresAt.getTime() < Date.now())
        return {
          status: 409,
          body: {
            error:
              "Preview expired or unavailable. Upload the file again to validate it.",
          },
        };
      if (p.result) return { status: 200, body: p.result };
      if (!p.rows.length)
        return {
          status: 400,
          body: { error: "No valid new responses to import." },
        };
      // Lock round against a concurrent close and serialize imports into the round.
      const [round] = await tx
        .select()
        .from(hrmsSurveyRoundsTable)
        .where(eq(hrmsSurveyRoundsTable.id, p.roundId))
        .for("update");
      if (!round || round.status !== "open")
        return {
          status: 409,
          body: {
            error: "This round is no longer open. Nothing was imported.",
          },
        };
      const inserted = await tx
        .insert(hrmsSurveyResponsesTable)
        .values(p.rows)
        .onConflictDoNothing()
        .returning({ id: hrmsSurveyResponsesTable.id });
      const result = {
        imported: inserted.length,
        duplicates: p.duplicates + p.rows.length - inserted.length,
        invalid: p.invalid,
      };
      await tx
        .update(hrmsSurveyImportPreviewsTable)
        .set({ result, rows: [] })
        .where(eq(hrmsSurveyImportPreviewsTable.token, token));
      return { status: 200, body: result };
    });
    res.status(outcome.status).json(outcome.body);
  } catch {
    // Never expose SQL parameters, comments or individual answers through the shared error handler.
    res.status(500).json({
      error:
        "Import could not be saved. No responses from this import were changed. Please retry.",
    });
  }
});
router.delete(
  "/hrms/survey/import/preview/:token",
  async (req, res): Promise<void> => {
    await db
      .delete(hrmsSurveyImportPreviewsTable)
      .where(
        and(
          eq(hrmsSurveyImportPreviewsTable.token, String(req.params.token)),
          eq(hrmsSurveyImportPreviewsTable.userId, req.user!.id),
        ),
      );
    res.json({ cancelled: true });
  },
);
export default router;
