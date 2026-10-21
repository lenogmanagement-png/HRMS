import { Router, type IRouter } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  hrmsSurveyActionsTable as actions,
  hrmsSurveyRoundsTable as rounds,
} from "@workspace/db";
import { requireModule } from "../middlewares/auth";

const idSchema = z.coerce.number().int().positive().max(2147483647);
const inputSchema = z
  .object({
    issue: z.string().trim().min(1).max(2000),
    action: z.string().trim().min(1).max(4000),
    owner: z.string().trim().min(1).max(200),
    targetDate: z.iso.date().nullable(),
    status: z.enum(["not_started", "in_progress", "completed", "on_hold"]),
  })
  .strict();
type Input = z.infer<typeof inputSchema>;
type Action = typeof actions.$inferSelect;
export interface SurveyActionStore {
  roundExists(roundId: number): Promise<boolean>;
  ready(): Promise<boolean>;
  list(roundId: number): Promise<Action[]>;
  create(roundId: number, input: Input): Promise<Action>;
  update(
    roundId: number,
    id: number,
    input: Input,
  ): Promise<Action | undefined>;
  remove(roundId: number, id: number): Promise<boolean>;
}
const databaseStore: SurveyActionStore = {
  async roundExists(roundId) {
    return (
      (
        await db
          .select({ id: rounds.id })
          .from(rounds)
          .where(eq(rounds.id, roundId))
      ).length > 0
    );
  },
  async ready() {
    const result = await db.execute(
      sql`SELECT to_regclass('hrms_survey_improvement_actions') IS NOT NULL AS ready`,
    );
    return result.rows[0]?.ready === true;
  },
  async list(roundId) {
    return db
      .select()
      .from(actions)
      .where(eq(actions.roundId, roundId))
      .orderBy(desc(actions.createdAt), desc(actions.id));
  },
  async create(roundId, input) {
    return (
      await db
        .insert(actions)
        .values({ ...input, roundId })
        .returning()
    )[0];
  },
  async update(roundId, id, input) {
    return (
      await db
        .update(actions)
        .set({ ...input, updatedAt: new Date() })
        .where(and(eq(actions.roundId, roundId), eq(actions.id, id)))
        .returning()
    )[0];
  },
  async remove(roundId, id) {
    return (
      (
        await db
          .delete(actions)
          .where(and(eq(actions.roundId, roundId), eq(actions.id, id)))
          .returning({ id: actions.id })
      ).length > 0
    );
  },
};

/** Store injection permits HTTP/permission verification without applying a migration. */
export function createSurveyActionRouter(
  store: SurveyActionStore = databaseStore,
): IRouter {
  const router = Router();
  const path = "/hrms/survey/rounds/:roundId/actions";
  router.use(
    "/hrms/survey/rounds/:roundId/actions",
    requireModule("hrms"),
    async (req, res, next) => {
      res.setHeader("Cache-Control", "private, no-store");
      const canManage =
        req.user?.status === "approved" &&
        ["super_admin", "hr_super_admin"].includes(req.user.role);
      if (!["GET", "HEAD"].includes(req.method) && !canManage) {
        res
          .status(403)
          .json({
            error:
              "Improvement actions can only be managed by authorized HR administrators.",
          });
        return;
      }
      const round = idSchema.safeParse(req.params.roundId);
      if (!round.success) {
        res.status(400).json({ error: "Invalid survey round." });
        return;
      }
      try {
        if (!(await store.roundExists(round.data))) {
          res.status(404).json({ error: "Survey round not found." });
          return;
        }
        const ready = await store.ready();
        if (!ready) {
          if (["GET", "HEAD"].includes(req.method))
            res.json({ storageReady: false, canManage, actions: [] });
          else
            res
              .status(503)
              .json({
                error:
                  "Action tracking is awaiting storage activation. Saving is not available yet.",
              });
          return;
        }
        next();
      } catch {
        res
          .status(500)
          .json({ error: "Could not access improvement actions." });
      }
    },
  );
  router.get(path, async (req, res) => {
    try {
      res.json({
        storageReady: true,
        canManage:
          req.user?.status === "approved" &&
          ["super_admin", "hr_super_admin"].includes(req.user.role),
        actions: await store.list(Number(req.params.roundId)),
      });
    } catch {
      res.status(500).json({ error: "Could not load improvement actions." });
    }
  });
  router.post(path, async (req, res) => {
    const parsed = inputSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({
          error:
            "Enter an issue, improvement action, owner, valid target date and supported status.",
        });
      return;
    }
    try {
      res
        .status(201)
        .json(await store.create(Number(req.params.roundId), parsed.data));
    } catch {
      res.status(500).json({ error: "Could not save improvement action." });
    }
  });
  router.put(`${path}/:id`, async (req, res) => {
    const id = idSchema.safeParse(req.params.id),
      parsed = inputSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: "Invalid action or action details." });
      return;
    }
    try {
      const action = await store.update(
        Number(req.params.roundId),
        id.data,
        parsed.data,
      );
      if (!action) {
        res
          .status(404)
          .json({
            error: "Improvement action not found in this survey round.",
          });
        return;
      }
      res.json(action);
    } catch {
      res.status(500).json({ error: "Could not update improvement action." });
    }
  });
  router.delete(`${path}/:id`, async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Invalid action." });
      return;
    }
    try {
      if (!(await store.remove(Number(req.params.roundId), id.data))) {
        res
          .status(404)
          .json({
            error: "Improvement action not found in this survey round.",
          });
        return;
      }
      res.status(204).end();
    } catch {
      res.status(500).json({ error: "Could not delete improvement action." });
    }
  });
  return router;
}
export default createSurveyActionRouter();
