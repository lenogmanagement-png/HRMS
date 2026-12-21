/**
 * The tutorial's dummy data.
 *
 * `data/captured.json` holds what the real API answered for every screen on
 * a database filled by `scripts/seed-dev-data.sh` and `seed-ic-payroll.mjs`
 * (an invented workforce), with every id moved to 900000 and above and every
 * person's name marked DEMO. It is loaded only when a lesson starts, so it
 * never weighs on the normal app. Module files add what a lesson needs on
 * top: in-memory saves, and records the seed does not create.
 */
import type { Routes, SandboxContext } from "../sandbox-kit";
import { CapturedAnswers, type CapturedAnswer } from "./captured";
import { registerStaff } from "./staff";
import { registerReference } from "./reference";
import { registerTraining } from "./training";
import { registerExternal } from "./external";
import { registerPayroll } from "./payroll";
import { registerSatisfaction } from "./satisfaction";
import { registerOrgChart } from "./orgchart";
import { registerRecruitment } from "./recruitment";
import { registerFteIcs } from "./fteIcs";

export interface FixtureData {
  captured: CapturedAnswer[];
}

let cache: Promise<FixtureData> | null = null;

/** Loads the dummy data once per page load (a fresh copy is made for each lesson run). */
export function loadFixtureData(): Promise<FixtureData> {
  cache ??= import("./data/captured.json").then((m) => ({
    captured: (m.default ?? m) as unknown as CapturedAnswer[],
  }));
  return cache;
}

/** Every module's dummy data, registered fresh for each lesson run. */
export function registerFixtures(routes: Routes, ctx: SandboxContext, data: FixtureData): void {
  const cap = new CapturedAnswers(data.captured);
  // Module handlers first (they are matched in order), captured reads last.
  registerReference(routes, cap);
  registerStaff(routes, ctx, cap);
  registerTraining(routes, cap);
  registerExternal(routes, cap);
  registerPayroll(routes, ctx, cap);
  registerSatisfaction(routes, cap);
  registerOrgChart(routes, cap);
  registerRecruitment(routes, ctx, cap);
  registerFteIcs(routes, ctx);
  cap.register(routes);
}
