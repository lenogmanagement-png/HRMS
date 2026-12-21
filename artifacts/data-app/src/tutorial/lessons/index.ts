import type { Lesson, PlannedLesson } from "../types";
import { basicsLesson } from "./basics";
import { employeesLesson } from "./employees";
import { dashboardLesson } from "./dashboard";
import { referenceLesson } from "./reference";
import { trainingLesson } from "./training";
import { externalLesson } from "./external";
import { payrollLesson } from "./payroll";
import { satisfactionLesson } from "./satisfaction";
import { orgChartLesson } from "./orgchart";
import { recruitmentLesson } from "./recruitment";
import { fteCeoLesson, fteHrLesson, fteReviewerLesson } from "./fteIcs";

/** Built lessons, in the order the picker suggests them. */
export const LESSONS: Lesson[] = [basicsLesson, employeesLesson, orgChartLesson, dashboardLesson, referenceLesson, trainingLesson, recruitmentLesson, externalLesson, payrollLesson, fteHrLesson, fteReviewerLesson, fteCeoLesson, satisfactionLesson];

/**
 * Lessons still to build. Only super admins see them in the picker, marked
 * "Coming soon", so nobody else is offered a lesson they cannot start. The
 * Users page is deliberately not taught.
 */
export const PLANNED_LESSONS: PlannedLesson[] = [];

export function findLesson(id: string): Lesson | undefined {
  return LESSONS.find((l) => l.id === id);
}
