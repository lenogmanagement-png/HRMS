import { Router, type IRouter } from "express";
import { eq, sql } from "drizzle-orm";
import { db, tutorialProgressTable } from "@workspace/db";

/**
 * The learner's own tutorial progress — the only thing the HRMS tutorial
 * writes. Every lesson runs on dummy data in the browser; this records that
 * a person finished one. Open to every signed-in user, scoped to themselves:
 * there is no way to read or write anyone else's progress here.
 *
 * Mounted below `requireAuth`. The tutorial write guard
 * (`middlewares/tutorial.ts`) lets `/api/tutorial/*` through on purpose.
 */
const router: IRouter = Router();

// Lesson ids are the front end's (`src/tutorial/lessons`). Not checked against
// a list, so adding a lesson needs no server change, but kept to a plain slug.
const LESSON_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

router.get("/tutorial/progress", async (req, res): Promise<void> => {
  const rows = await db
    .select({
      lessonId: tutorialProgressTable.lessonId,
      completedAt: tutorialProgressTable.completedAt,
    })
    .from(tutorialProgressTable)
    .where(eq(tutorialProgressTable.userId, req.user!.id));
  res.json(rows);
});

router.post("/tutorial/progress", async (req, res): Promise<void> => {
  const lessonId = typeof req.body?.lessonId === "string" ? req.body.lessonId : "";
  if (!LESSON_ID.test(lessonId)) {
    res.status(400).json({ error: "A valid lessonId is required" });
    return;
  }
  const [row] = await db
    .insert(tutorialProgressTable)
    .values({ userId: req.user!.id, lessonId })
    .onConflictDoUpdate({
      target: [tutorialProgressTable.userId, tutorialProgressTable.lessonId],
      set: { completedAt: sql`now()` },
    })
    .returning({
      lessonId: tutorialProgressTable.lessonId,
      completedAt: tutorialProgressTable.completedAt,
    });
  res.json(row);
});

export default router;
