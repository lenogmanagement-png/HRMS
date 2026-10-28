/** Synthetic frontend QA: the existing analytics function supplies all figures.
 * Serves only local GET fixtures; never connects to an application database.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
const require = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const built = await require("esbuild").build({
  entryPoints: ["artifacts/api-server/src/lib/trainingAnalytics.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { annualTrainingAnalytics } = await import(
  "data:text/javascript;base64," +
    Buffer.from(built.outputFiles[0].text).toString("base64")
);
const departments = [
  { id: 1, name: "Operations" },
  { id: 2, name: "Engineering and Technical Services" },
  { id: 3, name: "Finance" },
  { id: 4, name: "People and Administration" },
];
const employees = Array.from({ length: 9 }, (_, i) => ({
  id: i + 1,
  empCode: `QA-${i + 1}`,
  fullName: `Synthetic ${i + 1}`,
  departmentId: Math.min(4, Math.floor(i / 2) + 1),
  position: "Engineer",
  employmentType: i === 8 ? "ICS" : "FTE",
  gradeId: 1,
  joinDate: "2023-01-01",
  exitDate: i === 1 ? "2026-06-01" : null,
}));
const input = {
  employees,
  departments,
  periods: employees.map((e) => ({
    id: e.id,
    employeeId: e.id,
    departmentId: e.departmentId,
    employmentType: e.employmentType,
    gradeId: e.gradeId,
    startDate: e.joinDate,
    endDate: e.exitDate,
  })),
  records: [
    { employeeId: 1, hours: "13.5" },
    { employeeId: 2, hours: "8" },
    { employeeId: 3, hours: "60" },
    { employeeId: 7, hours: "6" },
  ].map((r, i) => ({
    ...r,
    id: i + 1,
    sessionId: null,
    sessionStatus: null,
    sessionDate: null,
    completedDate: "2026-01-10",
    status: "completed",
    certificateRequired: false,
    certificateReceived: false,
    trainingName: "Synthetic completed training",
  })),
  targets: [2025, 2026, 2027].flatMap((year) =>
    [1, 2, 3].map((departmentId) => ({ year, departmentId, targetHours: 40 })),
  ),
  sessions: [],
  allocations: [],
  budgets: [{ departmentId: 1, year: 2026, amount: "5000" }],
};
const original = JSON.stringify(input);
const server = createServer((req, res) => {
  assert.equal(req.method, "GET");
  const url = new URL(req.url, "http://127.0.0.1");
  let body;
  if (url.pathname === "/hrms/departments") body = departments;
  else if (url.pathname === "/hrms/grades") body = [{ id: 1, code: "G1" }];
  else if (url.pathname === "/hrms/dashboard/training") {
    const year = Number(url.searchParams.get("year"));
    const filters = Object.fromEntries(
      [...url.searchParams]
        .filter(([key]) => key !== "year")
        .map(([k, v]) => [k, /Id$/.test(k) ? Number(v) : v]),
    );
    body = {
      ...annualTrainingAnalytics(input, year, filters, "2026-10-28"),
      trend: [2025, 2026, 2027].map((year) => ({
        year,
        ...annualTrainingAnalytics(input, year, filters, "2026-10-28").summary,
      })),
      storageReady: true,
      canManageBudgets: false,
      departmentOptions: departments,
    };
  } else if (url.pathname === "/hrms/dashboard")
    body = {
      filters: { active: false, unfiltered: [] },
      headline: {
        total: 0,
        fte: 0,
        ics: 0,
        intern: 0,
        exited: 0,
        avg_age: null,
        attrition_rate: null,
      },
      demographics: {
        byDepartment: [],
        byGender: [],
        byLocation: [],
        byEducation: [],
        byGrade: [],
        byAgeBand: [],
        gradeByDepartment: [],
      },
      headcount: {
        headcountByYear: [],
        hiresByYear: [],
        exitsByYear: [],
        onboardingByDeptYear: [],
      },
      hiring: { byStatus: [], byDepartment: [] },
      training: {
        byDepartment: [],
        byCategory: [],
        budget: [],
        targets: [],
        summary: {},
        plannedSessions: [],
        recentSessions: [],
      },
      satisfaction: { latest: null, byDepartment: [], trend: [] },
    };
  else {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
try {
  const child = spawn(
    process.execPath,
    ["scripts/department-training-summary.browser.mjs"],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        TRAINING_VISUAL_QA_API: `http://127.0.0.1:${server.address().port}`,
        TRAINING_VISUAL_DEBUG_PORT: "9222",
      },
    },
  );
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(Error(`Browser QA failed: ${code}`)),
    );
  });
  assert.equal(JSON.stringify(input), original);
  console.log(
    "PASS: synthetic analytics inputs preserved; no database access or writes.",
  );
} finally {
  await new Promise((r) => server.close(r));
}
