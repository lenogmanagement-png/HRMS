import assert from "node:assert/strict";
import test from "node:test";
import {
  filterTrainingEmployees,
  UNASSIGNED_DEPARTMENT,
  type TrainingDirectoryFilters,
} from "../artifacts/data-app/src/lib/training-directory-filters.ts";
import type { TrainingDirectoryEmployee } from "../artifacts/data-app/src/lib/hrms-api.ts";
const base = {
  dateReviewCount: 0,
  position: "Engineer",
  requiredHours: 40,
  completedHours: 39.99,
  progress: 99.98,
  remainingHours: 0.01,
  latestTrainingDate: "2026-01-01",
  certificateStatus: "Yes",
  kpiStatus: "Incomplete",
  history: [],
} satisfies Partial<TrainingDirectoryEmployee>;
const employees: TrainingDirectoryEmployee[] = [
  {
    ...base,
    id: 1,
    empCode: "LEN-001",
    fullName: "Alice Tan",
    departmentName: "Operations",
    trainingAttended: ["Safety", "Technical"],
    history: [
      { trainingName: "Historic training" },
    ] as TrainingDirectoryEmployee["history"],
  },
  {
    ...base,
    id: 2,
    empCode: "LEN-002",
    fullName: "Bob Ali",
    departmentName: "Engineering",
    trainingAttended: ["Safety"],
    kpiStatus: "Complete",
    certificateStatus: "No",
  },
  {
    ...base,
    id: 3,
    empCode: "LEN-003",
    fullName: "Alice Lee",
    departmentName: "Engineering",
    trainingAttended: ["Technical"],
  },
  {
    ...base,
    id: 4,
    empCode: "LEN-004",
    fullName: "No Department",
    departmentName: null,
    trainingAttended: [],
    kpiStatus: "Not set",
    certificateStatus: "Not Applicable",
  },
];
const empty: TrainingDirectoryFilters = {
  search: "",
  department: "",
  training: "",
  certificate: "",
  kpi: "",
};
const ids = (changes: Partial<TrainingDirectoryFilters>, rows = employees) =>
  filterTrainingEmployees(rows, { ...empty, ...changes }).map((e) => e.id);
test("search accepts Employee Code, Employee Name, casing and surrounding/repeated whitespace", () => {
  assert.deepEqual(ids({ search: " len-001 " }), [1]);
  assert.deepEqual(ids({ search: " ALICE   TAN " }), [1]);
  assert.deepEqual(ids({ search: "alice" }), [1, 3]);
});
test("existing department, position and full historical name search remains available", () => {
  assert.deepEqual(ids({ search: "operations" }), [1]);
  assert.deepEqual(ids({ search: "Engineer" }), [1, 2, 3, 4]);
  assert.deepEqual(ids({ search: "historic training" }), [1]);
});
test("department and training names filter independently, including unassigned employees", () => {
  assert.deepEqual(ids({ department: "Engineering" }), [2, 3]);
  assert.deepEqual(ids({ training: "Safety" }), [1, 2]);
  assert.deepEqual(ids({ department: UNASSIGNED_DEPARTMENT }), [4]);
  assert.deepEqual(ids({ training: "Historic training" }), []);
});
test("all filters combine by intersection; zero matches and clearing are safe", () => {
  assert.deepEqual(
    ids({
      search: "len-",
      department: "Engineering",
      training: "Safety",
      certificate: "No",
      kpi: "Complete",
    }),
    [2],
  );
  assert.deepEqual(
    ids({ department: "Operations", training: "Safety", kpi: "Complete" }),
    [],
  );
  assert.deepEqual(ids({}), [1, 2, 3, 4]);
});
test("training filter follows selected reporting year summaries, preserving all history", () => {
  const historical = structuredClone(employees);
  historical[0].trainingAttended = ["Historic training"];
  assert.deepEqual(ids({ training: "Historic training" }, historical), [1]);
  assert.deepEqual(ids({ training: "Historic training" }), []);
  assert.deepEqual(ids({ kpi: "Not set" }), [4]);
});
test("filtering does not mutate employee history or calculations", () => {
  const original = structuredClone(employees);
  ids({
    search: " Alice ",
    department: "Operations",
    training: "Technical",
    kpi: "Incomplete",
  });
  assert.deepEqual(employees, original);
});
