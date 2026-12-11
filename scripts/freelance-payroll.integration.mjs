/** Real HTTP and PostgreSQL checks in a disposable local schema. Never connects to the application DB. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createPayrollTestDatabase } from "./payroll-test-database.mjs";
const testDatabase = await createPayrollTestDatabase();
const root = process.cwd(),
  require = createRequire(root + "/artifacts/api-server/package.json"),
  dbRequire = createRequire(root + "/lib/db/package.json");
const pool = new (dbRequire("pg").Pool)({
  connectionString: testDatabase.url,
  max: 1,
});
const schema = `freelance_payroll_qa_${Date.now()}`;
let server, routePool;
try {
  await pool.query(`CREATE SCHEMA ${schema}`);
  await pool.query(`SET search_path TO ${schema}`);
  // Batch assignees are real approved users under the current API contract.
  // Build the synthetic table from the current model so no account columns drift.
  const userBuild = await require("esbuild").build({
    entryPoints: [root + "/lib/db/src/schema/users.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["drizzle-orm", "drizzle-orm/pg-core"],
  });
  const userModule = { exports: {} };
  new Function("require", "module", "exports", userBuild.outputFiles[0].text)(
    dbRequire,
    userModule,
    userModule.exports,
  );
  const userConfig = dbRequire("drizzle-orm/pg-core").getTableConfig(
    userModule.exports.usersTable,
  );
  await pool.query(
    `CREATE TABLE users (${userConfig.columns.map((c) => `"${c.name}" ${c.getSQLType()}`).join(",")}, PRIMARY KEY(id))`,
  );
  for (const [id, firstName] of [
    [1, "QA"],
    [2, "Second"],
  ])
    await pool.query(
      "INSERT INTO users(id,first_name,last_name,company_type,email,phone,password_hash,role,status,module_access,module_view_only,is_management,is_payroll_hr,created_at,updated_at) VALUES($1,$2,'Administrator','lenog',$3,'QA','disabled','user','approved',ARRAY['hr-administration'],ARRAY[]::text[],$4,false,now(),now())",
      [id, firstName, `payroll-${id}@example.test`, id === 1],
    );
  await pool.query(
    await readFile("lib/db/migrations/20261029_freelance_payroll.sql", "utf8"),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261030_freelance_payroll_batches.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261030_freelance_payroll_batch_payment.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261030_freelance_payroll_batch_approval.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261030_payroll_signing_workflow.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261030_payroll_signature_positions.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261124_freelance_payroll_batch_recovery.sql",
      "utf8",
    ),
  );
  const projectCodeMigration = await readFile(
    "lib/db/migrations/20261125_freelance_payroll_project_codes.sql",
    "utf8",
  );
  await pool.query(projectCodeMigration);
  await pool.query(
    await readFile(
      "lib/db/migrations/20261126_freelance_payroll_groups.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      "lib/db/migrations/20261211_freelance_payroll_payslips.sql",
      "utf8",
    ),
  );
  routePool = new (dbRequire("pg").Pool)({
    connectionString: testDatabase.url,
    max: 5,
    options: `-c search_path=${schema}`,
  });
  globalThis.__payrollQaDb = dbRequire("drizzle-orm/node-postgres").drizzle(
    routePool,
  );
  const built = await require("esbuild").build({
    stdin: {
      contents: `export {default as router} from './artifacts/api-server/src/routes/freelancePayroll'; export {requireAuth} from './artifacts/api-server/src/middlewares/auth'; export * from './lib/db/src/freelance-payroll'; export * from './artifacts/data-app/src/lib/freelance-payroll-excel'; export * from './artifacts/data-app/src/lib/freelance-payroll-register';`,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    loader: { ".jpeg": "dataurl" },
    plugins: [
      {
        name: "isolated-local-db",
        setup(b) {
          b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
            path: "qa-db",
            namespace: "qa",
          }));
          b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
            contents: `export * from '${root}/lib/db/src/schema/index'; export const db=globalThis.__payrollQaDb; export const getUserBySessionToken=()=>{throw Error('Session access forbidden in QA')}`,
            loader: "ts",
            resolveDir: root,
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", built.outputFiles[0].text)(
    require,
    mod,
    mod.exports,
  );
  const {
    router,
    requireAuth,
    calculatePayroll,
    parsePayrollWorkbook,
    getPayrollStatus,
    filterPayrollRecords,
    overviewProjectCodes,
    summarizePayroll,
  } = mod.exports;
  const app = require("express")();
  app.use(require("express").json({ limit: "8mb" }));
  app.use((req, _res, next) => {
    const role = req.headers["x-qa-role"] || "writer";
    if (role !== "anonymous")
      req.user = {
        id: role === "second" ? 2 : 1,
        firstName: role === "second" ? "Second" : "QA",
        lastName: "Administrator",
        role: "user",
        status: role === "pending" ? "pending" : "approved",
        moduleAccess: role === "no-module" ? [] : ["hr-administration"],
        moduleViewOnly: role === "viewer" ? ["hr-administration"] : [],
      };
    next();
  });
  app.use(requireAuth);
  app.use(router);
  app.use((error, _req, res, _next) => {
    res.status(500).json({ error: error.message });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(path = "", method = "GET", body, role = "writer") {
    const r = await fetch(`${base}/hr-administration/payroll${path}`, {
      method,
      headers: { "content-type": "application/json", "x-qa-role": role },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: r.status === 204 ? null : await r.json() };
  }
  async function createBatch(payload, role = "writer") {
    const attempt = await call("/batches", "POST", payload, role);
    const warning = attempt.body?.duplicateWarning;
    if (!warning?.canProceed) return attempt;
    return call(
      "/batches",
      "POST",
      {
        ...payload,
        duplicateOverride: {
          token: warning.token,
          reason: "Intentional QA payroll batch",
        },
      },
      role,
    );
  }
  const initial = await call();
  assert.equal(initial.status, 200);
  assert.equal(initial.body.categories.length, 9);
  const category = initial.body.categories.find((c) => c.name === "Project");
  const personInput = {
    name: "Synthetic Contractor",
    nric: "QA-IDENTITY",
    bankName: "QA Bank",
    bankAccount: "0000123456789",
    position: "Technician",
    remark: "Synthetic test record",
  };
  const person = (await call("/manpower", "POST", personInput)).body;
  assert.equal(person.bankAccount, "0000123456789");
  const input = {
    manpowerId: person.id,
    categoryId: category.id,
    name: person.name,
    nric: person.nric,
    bankName: person.bankName,
    bankAccount: person.bankAccount,
    position: person.position,
    reference: "QA-SRF-2026",
    pic: "QA PIC",
    mode: "hourly",
    rate: 14,
    hours1: 32,
    hours15: 4,
    hours2: 10,
    lumpSum: 0,
    adjustment: -35,
    adjustment2: 10,
    remark: "Synthetic payroll only",
    year: 2026,
    month: 10,
    payPeriodStart: "2026-09-25",
    payPeriodEnd: "2026-10-24",
  };
  assert.deepEqual(calculatePayroll(input), { subtotal: 812, grandTotal: 787 });
  assert.deepEqual(
    calculatePayroll({
      ...input,
      rate: 14.125,
      hours1: 0.5,
      hours15: 0.25,
      hours2: 0.125,
      adjustment: 0,
      adjustment2: 0,
    }),
    { subtotal: 15.89, grandTotal: 15.89 },
  );
  assert.deepEqual(
    calculatePayroll({
      ...input,
      mode: "lump_sum",
      lumpSum: 350,
      adjustment: -25,
      adjustment2: 10,
    }),
    { subtotal: 350, grandTotal: 335 },
  );
  const created = await call("/records", "POST", input);
  assert.equal(created.status, 201);
  let record = created.body;
  assert.equal(record.grandTotal, "787.00");
  assert.equal(record.createdBy, 1);
  assert.equal(record.approvedAt, null);
  // Legacy imported payment values must not leak into current register data.
  await pool.query(
    "UPDATE freelance_payroll SET details = details || $1::jsonb WHERE id = $2",
    [JSON.stringify({ paymentDate: "2020-01-01", status: "DONE" }), record.id],
  );
  const legacyRead = (await call()).body.records.find(
    (row) => row.id === record.id,
  );
  assert.equal(legacyRead.details.paymentDate, undefined);
  assert.equal(legacyRead.details.status, undefined);
  for (const role of ["viewer", "no-module", "anonymous", "pending"]) {
    assert.equal(
      (await call("/records", "POST", input, role)).status,
      role === "anonymous" ? 401 : 403,
    );
    assert.equal(
      (
        await call(
          `/records/${record.id}/approve`,
          "POST",
          { version: record.version },
          role,
        )
      ).status,
      role === "anonymous" ? 401 : 403,
    );
    assert.equal(
      (
        await call(
          `/records/${record.id}`,
          "PUT",
          { version: record.version, input },
          role,
        )
      ).status,
      role === "anonymous" ? 401 : 403,
    );
    assert.equal(
      (
        await call(
          `/records/${record.id}?version=${record.version}`,
          "DELETE",
          undefined,
          role,
        )
      ).status,
      role === "anonymous" ? 401 : 403,
    );
    assert.equal(
      (
        await call(
          "/import",
          "POST",
          { manpower: [], categories: [], records: [] },
          role,
        )
      ).status,
      role === "anonymous" ? 401 : 403,
    );
  }
  assert.equal((await call("", "GET", undefined, "viewer")).status, 200);
  assert.equal((await call("", "GET", undefined, "no-module")).status, 403);
  assert.equal(
    (
      await call(`/records/${record.id}/approve`, "POST", {
        version: record.version,
      })
    ).status,
    410,
  );
  assert.equal(
    (await call()).body.records.find((row) => row.id === record.id).approvedAt,
    null,
  );
  assert.equal(getPayrollStatus(record), "PENDING");
  const edited = await call(`/records/${record.id}`, "PUT", {
    version: record.version,
    input: { ...input, remark: "Edited payroll" },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.approvedAt, null);
  assert.equal(
    (
      await call(`/records/${record.id}`, "PUT", {
        version: record.version,
        input,
      })
    ).status,
    409,
  );
  record = edited.body;
  const updatedPerson = await call(`/manpower/${person.id}`, "PUT", {
    version: person.version,
    input: { ...personInput, bankAccount: "000099999" },
  });
  assert.equal(updatedPerson.status, 200);
  assert.equal(
    (
      await call(`/manpower/${person.id}`, "PUT", {
        version: person.version,
        input: personInput,
      })
    ).status,
    409,
  );
  const renamedCategory = await call(`/categories/${category.id}`, "PUT", {
    version: category.version,
    input: { name: "QA Renamed Project", department: "Project" },
  });
  assert.equal(renamedCategory.status, 200);
  const saved = (await call()).body.records.find((r) => r.id === record.id);
  assert.equal(saved.details.bankAccount, "0000123456789");
  assert.equal(saved.categoryName, "Project");
  for (const bad of [
    { ...input, rate: -1 },
    { ...input, paymentDate: "2026-02-28" },
    { ...input, status: "DONE" },
    { ...input, grandTotal: 1 },
    { ...input, manpowerId: 0 },
    { ...input, pic: "" },
    { ...input, hours1: "10" },
  ])
    assert.equal((await call("/records", "POST", bad)).status, 400);
  const correction = await call("/records", "POST", {
    ...input,
    reference: "QA-SRF-2026-CORRECTION",
    rate: 17,
    hours1: 103,
    hours15: 0,
    hours2: 19,
    adjustment: -2992,
    adjustment2: 0,
  });
  assert.equal(correction.status, 201);
  assert.equal(correction.body.grandTotal, "-595.00");
  const details = { ...input };
  delete details.manpowerId;
  delete details.categoryId;
  delete details.payPeriodStart;
  delete details.payPeriodEnd;
  const payload = {
    manpower: [personInput],
    categories: [{ name: "Project", department: "Project" }],
    records: [
      { sourceKey: "synthetic-source-row-1", categoryName: "Project", details },
    ],
  };
  const imported = await call("/import", "POST", payload);
  assert.equal(imported.status, 200);
  assert.equal(imported.body.added, 1);
  const repeated = await call("/import", "POST", payload);
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.added, 0);
  assert.equal(repeated.body.skipped, 1);
  assert.equal(repeated.body.peopleAdded, 0);
  const before = (await call()).body;
  assert.equal(
    (
      await call("/import", "POST", {
        ...payload,
        records: [
          ...payload.records,
          {
            ...payload.records[0],
            details: { ...details, month: 13 },
          },
        ],
      })
    ).status,
    400,
  );
  assert.deepEqual((await call()).body, before);
  assert.equal(
    (await call(`/records/${correction.body.id}?version=999`, "DELETE")).status,
    409,
  );
  assert.equal(
    (
      await call(
        `/records/${correction.body.id}?version=${correction.body.version}`,
        "DELETE",
      )
    ).status,
    204,
  );
  // Read the provided source to validate mapping/reconciliation only; never seed application data.
  const bytes = await readFile(
    "tmp/Overall Freelance Payroll Summary 2026.xlsx",
  );
  const preview = await parsePayrollWorkbook(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  assert.equal(preview.sourceRows, 1596);
  assert.deepEqual(preview.statusSummary, {
    done: { count: 1567, amount: 2253945.87 },
    pending: { count: 29, amount: 90352.62 },
    unknown: 0,
    doneWithoutDate: 0,
  });
  assert.equal(preview.data.paymentUpdates.length, 8);
  assert.equal(preview.data.records.length, 1588);
  assert.equal(preview.issues.length, 8);
  assert.equal(preview.total, 2344298.49);
  assert.deepEqual(
    [
      ...new Set(
        preview.data.records.flatMap((row) =>
          row.projectCode ? [row.projectCode] : [],
        ),
      ),
    ].sort(),
    ["P25-005", "P25-007", "P25-014", "P26-016", "P26-021", "P26-024"],
  );
  assert.ok(
    preview.data.records.every(
      (row) => !row.projectCode || row.categoryName === "Project",
    ),
  );
  assert.ok(preview.warnings.some((w) => w.includes("Summary sheet")));
  assert.equal(preview.data.manpower.length, 424);
  assert.ok(
    preview.data.records.some(
      (r) => calculatePayroll(r.details).grandTotal === -595,
    ),
  );
  const xlsx = createRequire(root + "/artifacts/data-app/package.json")("xlsx");
  const headers = [
    "Contract/Project",
    "Reference",
    "PIC",
    "No.",
    "Name",
    "NRIC",
    "Bank",
    "Account",
    "Position",
    "Rate",
    "Hours",
    "1.5x",
    "2x",
    "Subtotal",
    "Adjustment",
    "Adjustment 2",
    "Grand Total",
    "Remark",
    "Payment Date",
    "Payment Month",
    " sTaTus ",
  ];
  const workbookRows = [
    [
      "Project",
      "QA-DONE-NO-DATE",
      "QA",
      1,
      "Synthetic A",
      "QA-A",
      "QA Bank",
      "QA Account",
      "Technician",
      20,
      2,
      0,
      0,
      40,
      0,
      0,
      40,
      "",
      null,
      "October",
      " dOnE ",
    ],
    [
      "Project",
      "QA-PENDING-WORKBOOK",
      "QA",
      2,
      "Synthetic B",
      "QA-B",
      "QA Bank",
      "QA Account",
      "Technician",
      30,
      2,
      0,
      0,
      60,
      0,
      0,
      60,
      "",
      "31/10/2026",
      "October",
      " pEnDiNg ",
    ],
    [
      "Project",
      "QA-UNKNOWN-WORKBOOK",
      "QA",
      3,
      "Synthetic C",
      "QA-C",
      "QA Bank",
      "QA Account",
      "Technician",
      30,
      2,
      0,
      0,
      60,
      0,
      0,
      60,
      "",
      null,
      "October",
      "Unknown",
    ],
  ];
  async function parseStatusRows() {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(
      book,
      xlsx.utils.aoa_to_sheet([["2026"], [], headers, ...workbookRows]),
      "Payroll Summary",
    );
    return parsePayrollWorkbook(
      xlsx.write(book, { type: "array", bookType: "xlsx" }),
    );
  }
  const statuses = await parseStatusRows();
  assert.deepEqual(statuses.statusSummary, {
    done: { count: 1, amount: 40 },
    pending: { count: 1, amount: 60 },
    unknown: 1,
    doneWithoutDate: 1,
  });
  assert.equal((await call("/import", "POST", statuses.data)).body.added, 3);
  const liveStatusRows = (await call()).body.records;
  const noDate = liveStatusRows.find(
    (row) => row.details.reference === "QA-DONE-NO-DATE",
  );
  assert.equal(getPayrollStatus(noDate), "DONE");
  assert.equal(noDate.workbookPayment.paymentDate, null);
  assert.equal(
    (
      await call("/batches", "POST", {
        name: "QA already done",
        approverId: 1,
        reviewerId: null,
        entries: [{ id: noDate.id, version: noDate.version }],
      })
    ).status,
    409,
  );
  workbookRows[0][18] = "2026-10-30";
  const withDate = await parseStatusRows();
  assert.equal(
    withDate.data.records[0].sourceKey,
    statuses.data.records[0].sourceKey,
  );
  assert.equal(
    (await call("/import", "POST", withDate.data)).body.paymentsUpdated,
    1,
  );
  workbookRows[0][18] = "2026-10-31";
  workbookRows[0][20] = "Pending";
  const revised = await call("/import", "POST", (await parseStatusRows()).data);
  assert.equal(revised.body.added, 0);
  const stillDone = (await call()).body.records.find(
    ({ id }) => id === noDate.id,
  );
  assert.deepEqual(stillDone.workbookPayment, {
    status: "DONE",
    paymentDate: "2026-10-30",
  });
  // Retain an extra year for UI filter checks.
  assert.equal(
    (
      await call("/records", "POST", {
        ...input,
        year: 2025,
        month: 1,
        payPeriodStart: "2024-12-25",
        payPeriodEnd: "2025-01-24",
        mode: "lump_sum",
        lumpSum: 120,
        adjustment: 0,
        adjustment2: 0,
      })
    ).status,
    201,
  );
  // Saved batches: server totals, one batch per entry, immutable snapshots,
  // all-or-nothing failures and simultaneous claims on separate connections.
  const batchA = (
    await call("/records", "POST", { ...input, reference: "QA-BATCH-A" })
  ).body;
  const batchB = (
    await call("/records", "POST", { ...input, reference: "QA-BATCH-B" })
  ).body;
  const batchC = (
    await call("/records", "POST", { ...input, reference: "QA-BATCH-C" })
  ).body;
  const batchPayload = {
    name: "QA October Batch",
    approverId: 1,
    reviewerId: null,
    entries: [
      { id: batchA.id, version: batchA.version },
      { id: batchB.id, version: batchB.version },
    ],
  };
  for (const role of ["viewer", "no-module", "anonymous", "pending"]) {
    assert.equal(
      (await call("/batches", "POST", batchPayload, role)).status,
      role === "anonymous" ? 401 : 403,
    );
  }
  for (const invalid of [
    { ...batchPayload, approverId: undefined },
    { ...batchPayload, reviewerId: undefined },
    { ...batchPayload, approverId: 2 }, // Existing user lacks Management approval.
    { ...batchPayload, reviewerId: 2147483647 },
    { ...batchPayload, payment: { paymentStatus: "DONE", paymentDate: null } },
    {
      ...batchPayload,
      payment: { paymentStatus: "DONE", paymentDate: "2026-02-30" },
    },
    {
      ...batchPayload,
      payment: { paymentStatus: "UNKNOWN", paymentDate: null },
    },
    { ...batchPayload, name: " " },
    { ...batchPayload, entries: [] },
    {
      ...batchPayload,
      entries: [batchPayload.entries[0], batchPayload.entries[0]],
    },
    { ...batchPayload, total: "0.01" },
  ])
    assert.equal((await call("/batches", "POST", invalid)).status, 400);
  assert.equal(
    (
      await call("/batches", "POST", {
        ...batchPayload,
        entries: [{ id: batchA.id, version: 999 }],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("/batches", "POST", {
        ...batchPayload,
        entries: [batchPayload.entries[0], { id: 2147483647, version: 1 }],
      })
    ).status,
    409,
  );
  assert.equal((await call()).body.batches.length, 0);
  const savedBatch = await call("/batches", "POST", batchPayload);
  assert.equal(savedBatch.status, 201);
  assert.equal(savedBatch.body.total, "1574.00");
  assert.equal(savedBatch.body.records.length, 2);
  assert.equal(savedBatch.body.preparedBy, "QA Administrator");
  assert.equal(savedBatch.body.paymentStatus, "PENDING");
  assert.equal(savedBatch.body.paymentDate, null);
  let dataAfterBatch = (await call()).body;
  const reported = dataAfterBatch.records.find((r) => r.id === batchA.id);
  assert.equal(reported.batchId, savedBatch.body.id);
  assert.equal(reported.version, batchA.version + 1);
  assert.equal(
    (
      await call("/batches", "POST", {
        ...batchPayload,
        entries: [{ id: reported.id, version: reported.version }],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("/batches", "POST", {
        ...batchPayload,
        entries: [
          { id: batchC.id, version: batchC.version },
          { id: reported.id, version: reported.version },
        ],
      })
    ).status,
    409,
  );
  assert.equal(
    (await call()).body.records.find((r) => r.id === batchC.id).batchId,
    null,
  );
  assert.equal(
    (
      await call(
        `/records/${reported.id}?version=${reported.version}`,
        "DELETE",
      )
    ).status,
    409,
  );
  const racePayload = {
    name: "Concurrent batch",
    approverId: 1,
    reviewerId: null,
    entries: [{ id: batchC.id, version: batchC.version }],
  };
  const raced = await Promise.all([
    createBatch(racePayload),
    createBatch(racePayload, "second"),
  ]);
  assert.deepEqual(raced.map((r) => r.status).sort(), [201, 409]);
  const changedReported = await call(`/records/${reported.id}`, "PUT", {
    version: reported.version,
    input: { ...reported.details, adjustment: 10 },
  });
  assert.equal(changedReported.status, 409);
  dataAfterBatch = (await call("", "GET", undefined, "viewer")).body;
  assert.equal(dataAfterBatch.batches.length, 2);
  assert.deepEqual(
    dataAfterBatch.batches.find((b) => b.id === savedBatch.body.id).records,
    savedBatch.body.records,
  );
  assert.equal(
    dataAfterBatch.records.find((r) => r.id === reported.id).batchId,
    savedBatch.body.id,
  );
  assert.equal(getPayrollStatus(reported, savedBatch.body), "PENDING");
  console.log(
    "PASS: payroll calculations, CRUD/import, rejection of line approvals, immutable reported entries, batch membership, duplicate/concurrent claim prevention and legacy workbook reconciliation. Run payroll-workflow.integration.mjs for the four-flow signing checks.",
  );

  if (process.env.PAYROLL_BROWSER === "1") {
    const child = spawn(
      process.execPath,
      ["scripts/freelance-payroll.browser.mjs"],
      { stdio: "inherit", env: { ...process.env, PAYROLL_QA_API: base } },
    );
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0
          ? resolve()
          : reject(Error("Browser checks failed: " + code)),
      );
    });
  }
  const pendingEntry = liveStatusRows.find(
    (row) => row.details.reference === "QA-PENDING-WORKBOOK",
  );
  const settled = await createBatch({
    name: "QA settled batch",
    approverId: 1,
    reviewerId: null,
    entries: [{ id: pendingEntry.id, version: pendingEntry.version }],
  });
  assert.equal(settled.status, 201);
  await pool.query(
    "UPDATE freelance_payroll_batches SET payment_status = 'DONE', payment_date = '2026-10-29' WHERE id = $1",
    [settled.body.id],
  );
  const settledBefore = (await call(`/batches/${settled.body.id}`)).body;
  workbookRows[1][18] = "2026-10-25";
  workbookRows[1][20] = "Done";
  assert.equal(
    (await call("/import", "POST", (await parseStatusRows()).data)).body.added,
    0,
  );
  assert.deepEqual(
    (await call(`/batches/${settled.body.id}`)).body,
    settledBefore,
  );
  const confirmedReport = await call(
    "/batch-report?paymentDate=2026-10-29&department=Project&status=DONE",
  );
  assert.ok(confirmedReport.body.rows.some(({ id }) => id === pendingEntry.id));
  const conflictingReport = await call(
    "/batch-report?paymentDate=2026-10-25&department=Project&status=DONE",
  );
  assert.ok(
    conflictingReport.body.rows.every(({ id }) => id !== pendingEntry.id),
  );
  const extraPayment = [...workbookRows[1]];
  extraPayment[1] = "QA-MULTIPLE-WORKBOOK-PAYMENTS";
  extraPayment[18] = "2026-10-05";
  extraPayment[20] = "Pending";
  workbookRows.push(extraPayment);
  const firstPayment = (await parseStatusRows()).data;
  assert.equal((await call("/import", "POST", firstPayment)).body.added, 1);
  extraPayment[18] = "2026-10-15";
  const laterPayment = (await parseStatusRows()).data;
  assert.equal(
    laterPayment.records.at(-1).sourceKey,
    firstPayment.records.at(-1).sourceKey,
  );
  assert.equal((await call("/import", "POST", laterPayment)).body.added, 1);
  assert.equal((await call("/import", "POST", laterPayment)).body.added, 0);
  const workbookPayments = (await call()).body.records.filter(
    ({ details }) => details.reference === extraPayment[1],
  );
  assert.equal(workbookPayments.length, 2);
  assert.equal(workbookPayments[0].grandTotal, workbookPayments[1].grandTotal);
  assert.deepEqual(
    workbookPayments
      .map(({ workbookPayment }) => workbookPayment.paymentDate)
      .sort(),
    ["2026-10-05", "2026-10-15"],
  );
  if (process.env.PAYROLL_SOURCE_IMPORT === "1") {
    const sourceImport = await call("/import", "POST", preview.data);
    assert.equal(sourceImport.status, 200);
    assert.equal(sourceImport.body.added, 1588);
    const sourceAgain = await call("/import", "POST", preview.data);
    assert.equal(sourceAgain.status, 200);
    assert.equal(sourceAgain.body.added, 0);
    assert.equal(sourceAgain.body.skipped, 1588);
    const actual = (await call()).body;
    const workbookRows = actual.records.filter(
      (row) => row.workbookPayment && !row.details.reference.startsWith("QA-"),
    );
    const completed = workbookRows.filter(
      (row) => getPayrollStatus(row) === "DONE",
    );
    assert.equal(completed.length, 1559);
    assert.equal(workbookRows.length - completed.length, 29);
    assert.equal(
      completed.reduce(
        (sum, row) => sum + Math.round(Number(row.grandTotal) * 100),
        0,
      ),
      225394587,
    );
    const departmentByName = new Map(
      actual.categories.map((category) => [category.name, category.department]),
    );
    for (const status of ["DONE", "PENDING"]) {
      const row = workbookRows.find(
        (record) =>
          record.workbookPayment.status === status &&
          ["Operation", "Project"].includes(
            departmentByName.get(record.categoryName),
          ),
      );
      const department = departmentByName.get(row.categoryName);
      const report = await call(
        `/batch-report?paymentDate=${row.workbookPayment.paymentDate}&department=${department}&status=${status}`,
      );
      assert.equal(report.status, 200);
      assert.equal(
        report.body.rows.some(({ id }) => id === row.id),
        true,
      );
      assert.ok(
        report.body.rows.every(
          (row) => row.status === status && row.department === department,
        ),
      );
    }
    const importedTotal = await pool.query(
      "SELECT sum(grand_total)::text AS total FROM freelance_payroll WHERE source_key IS NOT NULL AND source_key <> $1 AND details->>'reference' NOT LIKE 'QA-%'",
      [
        // Exclude the synthetic source row created above.
        (await import("node:crypto"))
          .createHash("sha256")
          .update("synthetic-source-row-1")
          .digest("hex"),
      ],
    );
    assert.equal(Number(importedTotal.rows[0].total), 2344298.49);
    console.log(
      "PASS: all 1,588 valid source rows imported into isolated QA storage, exact RM 2,344,298.49 total, and full re-import skipped without duplicating records.",
    );
  }
  {
    const contract = initial.body.categories.find((ref) =>
      ref.name.startsWith("C24-006"),
    );
    const miscellaneous = initial.body.categories.find(
      (ref) => ref.name === "Miscellaneous",
    );
    assert.equal(contract.department, "Project");
    const makeProjectRow = (ref, reference, code, name, status, amount) => {
      const row = [...workbookRows[0]];
      row[0] = ref.name;
      row[1] = reference;
      row[4] = name;
      row[5] = name;
      row[9] = 0;
      row[13] = row[16] = amount;
      row[20] = status;
      row[21] = code;
      return row;
    };
    async function parseProjectRows(
      rows,
      dedicated = true,
      savedCategories = [],
    ) {
      const book = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(
        book,
        xlsx.utils.aoa_to_sheet([
          ["2026"],
          [],
          dedicated ? [...headers, "Project Code"] : headers,
          ...rows,
        ]),
        "Payroll Summary",
      );
      return parsePayrollWorkbook(
        xlsx.write(book, { type: "array", bookType: "xlsx" }),
        savedCategories,
      );
    }
    const firstProjectRows = [
      makeProjectRow(
        category,
        "QA-SRF-DONE",
        "QA-PROJECT-1",
        "QA Project A",
        "Done",
        40,
      ),
      makeProjectRow(
        category,
        "QA-SRF-PENDING",
        "qa-project-1",
        "QA Project B",
        "Pending",
        60,
      ),
      makeProjectRow(
        contract,
        "P24-901",
        "QA-CONTRACT",
        "QA Contract A",
        "Done",
        80,
      ),
      makeProjectRow(
        miscellaneous,
        "P24-902",
        "QA-MISC",
        "QA Misc A",
        "Pending",
        90,
      ),
    ];
    const firstProjects = await parseProjectRows(firstProjectRows);
    assert.deepEqual(
      firstProjects.data.records.map((row) => row.projectCode),
      ["QA-PROJECT-1", "qa-project-1", undefined, undefined],
    );
    assert.equal(
      (await call("/import", "POST", firstProjects.data)).body.added,
      4,
    );
    const secondProjects = await parseProjectRows(
      [
        makeProjectRow(
          category,
          "P24-903",
          undefined,
          "QA Project C",
          "Done",
          125,
        ),
      ],
      false,
    );
    assert.equal(
      (await call("/import", "POST", secondProjects.data)).body.added,
      1,
    );
    const imported = (await call()).body;
    assert.equal(
      imported.projectCodes.filter((code) => /^qa-project-1$/i.test(code))
        .length,
      1,
    );
    assert.ok(imported.projectCodes.includes("P24-903"));
    assert.ok(
      !imported.projectCodes.some((code) =>
        ["QA-MISC", "QA-CONTRACT", "P24-901", "P24-902"].includes(code),
      ),
    );
    assert.deepEqual(
      imported.categories.find((ref) => ref.id === category.id).projectCodes,
      [],
    );

    const mapped = await call("/categories", "POST", {
      name: "QA Named Project",
      department: "Operation",
      isProject: true,
      projectCodes: [
        "qa-project-1",
        "QA-PROJECT-1",
        "P24-903",
        "QA Manual Code",
        "qa manual code",
      ],
    });
    assert.equal(mapped.status, 201);
    assert.deepEqual(mapped.body.projectCodes, [
      "P24-903",
      "QA Manual Code",
      "QA-PROJECT-1",
    ]);
    for (const ref of [contract, miscellaneous]) {
      assert.equal(
        (
          await call(`/categories/${ref.id}`, "PUT", {
            input: {
              name: ref.name,
              department: ref.department,
              projectCodes: ["QA-PROJECT-1"],
            },
            version: ref.version,
          })
        ).status,
        400,
      );
    }
    assert.equal(
      (
        await call(`/categories/${mapped.body.id}`, "PUT", {
          input: {
            name: mapped.body.name,
            department: mapped.body.department,
            projectCodes: ["NA"],
          },
          version: mapped.body.version,
        })
      ).status,
      400,
    );
    const { records, categories, batches, projectCodes } = (await call()).body;
    assert.deepEqual(
      overviewProjectCodes(
        records,
        categories,
        String(mapped.body.id),
        projectCodes,
      ),
      ["P24-903", "QA Manual Code", "QA-PROJECT-1"],
    );
    assert.deepEqual(
      overviewProjectCodes(
        records,
        categories,
        String(contract.id),
        projectCodes,
      ),
      [],
    );
    const batchById = new Map(batches.map((batch) => [batch.id, batch]));
    assert.ok(
      overviewProjectCodes(records, categories, "all", projectCodes).includes(
        "QA Manual Code",
      ),
    );
    assert.ok(!projectCodes.includes("QA Manual Code"));
    const filters = {
      year: 2026,
      month: "10",
      category: String(mapped.body.id),
      approval: "all",
      search: "",
    };
    const filtered = filterPayrollRecords(records, batchById, filters, {
      categories,
      code: "qa-project-1",
    });
    assert.deepEqual(summarizePayroll(filtered, batchById), {
      amount: 100,
      entries: 2,
      manpower: 2,
      doneAmount: 40,
      doneEntries: 1,
      pendingAmount: 60,
      pendingEntries: 1,
    });
    assert.equal(
      summarizePayroll(
        filterPayrollRecords(records, batchById, filters, {
          categories,
          code: "",
        }),
        batchById,
      ).amount,
      225,
    );
    assert.equal(
      filterPayrollRecords(
        records,
        batchById,
        { ...filters, month: "9" },
        { categories, code: "qa-project-1" },
      ).length,
      0,
    );

    firstProjectRows[0][21] = "QA-REVISED";
    const updatedMapping = await call(`/categories/${mapped.body.id}`, "PUT", {
      input: {
        name: mapped.body.name,
        department: mapped.body.department,
        projectCodes: [...mapped.body.projectCodes, "QA-UNKNOWN-WORKBOOK"],
      },
      version: mapped.body.version,
    });
    assert.equal(updatedMapping.status, 200);
    const current = (await call()).body;
    const formerlyUncoded = filterPayrollRecords(
      current.records,
      batchById,
      filters,
      {
        categories: current.categories,
        code: "qa-unknown-workbook",
      },
    );
    assert.equal(summarizePayroll(formerlyUncoded, batchById).amount, 60);
    assert.equal(formerlyUncoded[0].details.projectCode, undefined);
    const knownMapping = await parseProjectRows(
      [category, contract, miscellaneous].map((ref) =>
        makeProjectRow(
          ref,
          "qa manual code",
          undefined,
          ref.name,
          "Pending",
          50,
        ),
      ),
      false,
      current.categories,
    );
    assert.deepEqual(
      knownMapping.data.records.map(({ projectCode }) => projectCode),
      ["qa manual code", undefined, undefined],
    );
    assert.equal(
      (
        await call(
          "/import",
          "POST",
          (await parseProjectRows(firstProjectRows)).data,
        )
      ).body.added,
      0,
    );
    const repeated = (await call()).body;
    assert.equal(
      repeated.records.find((row) => row.details.reference === "QA-SRF-DONE")
        .details.projectCode,
      "QA-PROJECT-1",
    );
    assert.ok(!repeated.projectCodes.includes("QA-REVISED"));
    const historical = repeated.records.find(
      (row) => row.details.reference === "P24-903",
    );
    await pool.query(
      "UPDATE freelance_payroll SET details = details - 'projectCode' WHERE id = $1",
      [historical.id],
    );
    await pool.query(
      "DELETE FROM freelance_project_codes WHERE key = 'p24-903'",
    );
    await pool.query(projectCodeMigration);
    await pool.query(projectCodeMigration);
    const backfilled = (await call()).body;
    assert.equal(
      backfilled.records.find((row) => row.id === historical.id).details
        .projectCode,
      "P24-903",
    );
    assert.equal(
      backfilled.projectCodes.filter((code) => code === "P24-903").length,
      1,
    );
    assert.equal(
      backfilled.records.find((row) => row.details.reference === "P24-901")
        .details.projectCode,
      undefined,
    );
    assert.equal(
      backfilled.records.find((row) => row.details.reference === "P24-902")
        .details.projectCode,
      undefined,
    );
    console.log(
      "PASS: category-gated Project Code import, unique catalog, multi-code Project mapping, combined Overview filters and reconciled totals, historical code retention and idempotent backfill.",
    );
  }
  console.log(
    "PASS: hourly/lump sum/correction calculations, real PostgreSQL CRUD, snapshots, all authorized users creating/approving, read-only and no-access enforcement, concurrent-update protection, approval reset, idempotent transactional import, workbook reconciliation.",
  );
} finally {
  try {
    if (server) await new Promise((r) => server.close(r));
    if (routePool) await routePool.end();
    await pool.end();
  } finally {
    delete globalThis.__payrollQaDb;
    await testDatabase.close();
  }
}
