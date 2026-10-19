/** Exercise the actual frontend fetch client and shared React Query client without network/database access. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const { build } = require("esbuild");
const built = await build({
  stdin: {
    contents: `export * as api from './artifacts/data-app/src/lib/hrms-api.ts'; export {queryClient} from './artifacts/data-app/src/lib/query-client.ts';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
});
const mod = { exports: {} };
new Function("require", "module", "exports", built.outputFiles[0].text)(
  require,
  mod,
  mod.exports,
);
const { api, queryClient } = mod.exports;
const originalFetch = globalThis.fetch;
const reads = [];
let status = 200;
globalThis.fetch = async (path, init) => {
  reads.push([path, init]);
  return new Response(
    status === 204
      ? null
      : JSON.stringify(
          status === 200
            ? { id: 1, added: 1 }
            : { error: "Denied QA mutation" },
        ),
    { status, headers: { "content-type": "application/json" } },
  );
};
const allKeys = [
  ["hrms-training-directory", 2025],
  ["hrms-training-directory", 2026],
  ["hrms-targets", 2025],
  ["hrms-targets", 2026],
  ["hrms-matrix"],
  ["hrms-sessions"],
  ["hrms-expiring"],
  ["hrms-training-summary"],
  ["hrms-dashboard"],
  ["hrms-courses"],
  ["hrms-employees"],
  ["hrms-survey-rounds"],
  ["hrms-training-analytics", 2025],
  ["hrms-training-analytics", 2026],
];
const reset = () =>
  allKeys.forEach((key) => queryClient.setQueryData(key, { qa: true }));
const stale = () =>
  allKeys
    .filter((key) => queryClient.getQueryState(key).isInvalidated)
    .map((key) => JSON.stringify(key))
    .sort();
const expected = (keys) => keys.map((key) => JSON.stringify(key)).sort();
try {
  reset();
  await api.saveDirectoryTraining({
    employeeId: 1,
    courseId: null,
    trainingName: "QA",
    completedDate: "2026-01-01",
    hours: 1,
    certificateRequired: true,
    certificateReceived: false,
  });
  assert.deepEqual(
    stale(),
    expected(
      allKeys.filter((k) =>
        [
          "hrms-training-directory",
          "hrms-matrix",
          "hrms-sessions",
          "hrms-expiring",
          "hrms-training-summary",
          "hrms-dashboard",
          "hrms-training-analytics",
        ].includes(k[0]),
      ),
    ),
  );
  reset();
  await api.uploadTrainingDocument(1, new Blob(["%PDF-QA"]));
  assert.deepEqual(stale(), expected(allKeys.slice(0, 2)));
  reset();
  await api.setTrainingTarget(10, 2026, 40);
  assert.deepEqual(
    stale(),
    expected([
      ["hrms-targets", 2026],
      ["hrms-training-directory", 2026],
      ["hrms-dashboard"],
      ["hrms-training-analytics",2025],
      ["hrms-training-analytics",2026],
    ]),
  );
  reset();
  await api.saveAnnualTrainingBudget(10,2026,'1000.50');
  assert.deepEqual(stale(),expected([['hrms-training-analytics',2025],['hrms-training-analytics',2026]]));
  reset();
  await api.saveTrainingCostAllocation(1,10,'60.25');
  assert.deepEqual(stale(),expected([['hrms-training-analytics',2025],['hrms-training-analytics',2026]]));
  reset();
  status = 403;
  await assert.rejects(api.recordAttendance(1, [1]), /Denied QA mutation/);
  assert.deepEqual(stale(), []);
  status = 204;
  reset();
  await api.removeDirectoryTraining(1);
  assert.ok(
    stale().includes(JSON.stringify(["hrms-training-directory", 2026])),
  );
  status = 200;
  reset();
  const controller = new AbortController();
  await api.getTrainingDirectory(2026, controller.signal);
  assert.deepEqual(stale(), []);
  assert.equal(reads.at(-1)[1].cache, "no-store");
  assert.equal(reads.at(-1)[1].signal, controller.signal);
  await api.listTrainingTargets(2026);
  assert.equal(reads.at(-1)[1].cache, "no-store");
  assert.equal(
    reads.some(([path]) => path.includes("survey")),
    false,
  );
  console.log(
    "PASS: real frontend API client + React Query: successful saves, uploads, 204 removal and year-specific targets invalidate the right cached queries; denied writes do not; training GETs bypass HTTP caching and preserve cancellation. No network/database access.",
  );
} finally {
  queryClient.clear();
  globalThis.fetch = originalFetch;
}
