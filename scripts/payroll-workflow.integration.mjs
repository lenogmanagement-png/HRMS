/** Isolated local PostgreSQL/HTTP checks. Never connects to the application DB. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createPayrollTestDatabase } from "./payroll-test-database.mjs";
const testDatabase = await createPayrollTestDatabase();
const root = process.cwd(),
  require = createRequire(root + "/artifacts/api-server/package.json"),
  dbRequire = createRequire(root + "/lib/db/package.json");
const schema = `payroll_workflow_qa_${Date.now()}`;
const pool = new (dbRequire("pg").Pool)({
  connectionString: testDatabase.url,
  max: 5,
  options: `-c search_path=${schema}`,
});
let server;
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==";
const roles = {
  admin: 1,
  preparer: 2,
  reviewer: 3,
  manager: 4,
  hr: 5,
  viewer: 6,
  blocked: 7,
};
try {
  await pool.query(`CREATE SCHEMA ${schema}`);
  globalThis.__workflowDb = dbRequire("drizzle-orm/node-postgres").drizzle(
    pool,
  );
  const built = await require("esbuild").build({
    stdin: {
      contents: `export {default as router} from './artifacts/api-server/src/routes/freelancePayroll'; export {default as adminRouter} from './artifacts/api-server/src/routes/adminUsers'; export {requireAuth} from './artifacts/api-server/src/middlewares/auth'; export {usersTable} from './lib/db/src/schema/users'; export * from './lib/db/src/freelance-payroll';`,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    plugins: [
      {
        name: "qa-db",
        setup(b) {
          b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
            path: "qa-db",
            namespace: "qa",
          }));
          b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
            contents: `export * from '${root}/lib/db/src/schema/index'; export const db=globalThis.__workflowDb; export const getUserBySessionToken=()=>{throw Error('Session access disabled in QA')}`,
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
    adminRouter,
    requireAuth,
    usersTable,
    getPayrollStatus,
    PAYROLL_COMPANY_CHOP,
  } = mod.exports;
  const config = dbRequire("drizzle-orm/pg-core").getTableConfig(usersTable);
  await pool.query(
    `CREATE TABLE users (${config.columns.map((c) => `"${c.name}" ${c.getSQLType()}`).join(",")}, PRIMARY KEY(id))`,
  );
  for (const file of [
    "20261029_freelance_payroll.sql",
    "20261030_freelance_payroll_batches.sql",
    "20261030_freelance_payroll_batch_payment.sql",
    "20261030_freelance_payroll_batch_approval.sql",
    "20261030_payroll_signing_workflow.sql",
    "20261124_freelance_payroll_batch_recovery.sql",
    "20261125_freelance_payroll_project_codes.sql",
  ])
    await pool.query(await readFile("lib/db/migrations/" + file, "utf8"));
  for (const [role, id] of Object.entries(roles))
    await pool.query(
      `INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,role,status,module_access,module_view_only,is_management,is_payroll_hr,created_at,updated_at) VALUES($1,'QA',$2,$3,'disabled','','lenog',$4,'approved',$5,$6,$7,$8,now(),now())`,
      [
        id,
        role[0].toUpperCase() + role.slice(1),
        role + "@example.test",
        role === "admin" ? "super_admin" : "user",
        role === "blocked" ? [] : ["hr-administration"],
        role === "viewer" ? ["hr-administration"] : [],
        role === "manager",
        role === "hr",
      ],
    );
  await pool.query(
    "UPDATE users SET position = CASE id WHEN 2 THEN 'Payroll Executive' WHEN 3 THEN 'HR Reviewer' WHEN 4 THEN 'Managing Director' ELSE position END",
  );
  const app = require("express")();
  app.use(require("express").json({ limit: "2mb" }));
  app.use(async (req, _res, next) => {
    try {
      const role = req.headers["x-qa-role"] || "preparer";
      if (role !== "anonymous") {
        const {
          rows: [row],
        } = await pool.query("SELECT * FROM users WHERE id=$1", [roles[role]]);
        req.user = {
          id: row.id,
          firstName: row.first_name,
          lastName: row.last_name,
          role: row.role,
          status: row.status,
          moduleAccess: row.module_access,
          moduleViewOnly: row.module_view_only,
          isManagement: row.is_management,
          isPayrollHr: row.is_payroll_hr,
        };
      }
      next();
    } catch (e) {
      next(e);
    }
  });
  app.use(requireAuth);
  app.use(router);
  app.use(adminRouter);
  app.use((e, _req, res, _next) => {
    console.error(e);
    res.status(500).json({ error: e.message });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(
    path = "",
    method = "GET",
    body,
    role = "preparer",
    admin = false,
  ) {
    const response = await fetch(
      base + (admin ? "" : "/hr-administration/payroll") + path,
      {
        method,
        headers: { "content-type": "application/json", "x-qa-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  }
  const sigPath = "/admin/users/2/signature";
  assert.equal(
    (await call(sigPath, "GET", undefined, "preparer", true)).status,
    403,
  );
  assert.equal(
    (await call(sigPath, "PATCH", { image: png }, "anonymous", true)).status,
    401,
  );
  assert.equal(
    (
      await call(
        sigPath,
        "PATCH",
        { image: "data:image/svg+xml;base64,PHN2Zz4=" },
        "admin",
        true,
      )
    ).status,
    400,
  );
  assert.equal(
    (await call(sigPath, "PATCH", { image: png }, "admin", true)).status,
    200,
  );
  assert.equal(
    (await call(sigPath, "GET", undefined, "admin", true)).body.image,
    png,
  );
  assert.equal(
    (
      await call(
        "/admin/users/2/payroll-signing",
        "PATCH",
        { isManagement: true, isPayrollHr: true },
        "preparer",
        true,
      )
    ).status,
    403,
  );
  const data = (await call()).body;
  const person = (
    await call("/manpower", "POST", {
      name: "Synthetic Workflow Contractor",
      nric: "DEMO-WORKFLOW",
      bankName: "Demo Bank",
      bankAccount: "0000-DEMO-01",
      position: "Technician",
      remark: "Synthetic QA only",
    })
  ).body;
  const input = {
    manpowerId: person.id,
    categoryId: data.categories[0].id,
    name: person.name,
    nric: person.nric,
    bankName: person.bankName,
    bankAccount: person.bankAccount,
    position: person.position,
    reference: "QA-WORKFLOW",
    pic: "QA PIC",
    mode: "hourly",
    rate: 20,
    hours1: 8,
    hours15: 2,
    hours2: 1,
    lumpSum: 0,
    adjustment: -10,
    adjustment2: 5,
    remark: "Synthetic workflow data",
    year: 2026,
    month: 10,
  };
  const rows = [];
  for (let i = 0; i < 2; i++) {
    const r = await call("/records", "POST", {
      ...input,
      reference: "QA-WORKFLOW-" + i,
    });
    assert.equal(r.status, 201);
    rows.push(r.body);
  }
  let created = await call("/batches", "POST", {
    name: "QA Four Flow Report",
    approverId: roles.manager,
    reviewerId: roles.reviewer,
    entries: rows.map(({ id, version }) => ({ id, version })),
  });
  assert.equal(created.status, 201);
  let batch = created.body;
  assert.equal(batch.paymentStatus, "PENDING");
  assert.equal(batch.paymentDate, null);
  assert.equal(
    getPayrollStatus({ ...rows[0], batchId: batch.id }, batch),
    "PENDING",
  );
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/approve`,
        "POST",
        { version: batch.version },
        "manager",
      )
    ).status,
    410,
  );
  assert.equal(
    (
      await call(`/batches/${batch.id}/payment`, "PATCH", {
        version: batch.version,
        payment: { paymentStatus: "DONE", paymentDate: "2026-01-01" },
      })
    ).status,
    410,
  );
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/finalise`,
        "POST",
        { version: batch.version, expectedPaymentDate: "2026-11-01" },
        "hr",
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/sign`,
        "POST",
        { version: batch.version, step: "reviewed" },
        "reviewer",
      )
    ).status,
    409,
  );
  for (const role of ["viewer", "blocked", "anonymous"])
    assert.equal(
      (
        await call(
          `/batches/${batch.id}/sign`,
          "POST",
          { version: batch.version, step: "prepared" },
          role,
        )
      ).status,
      role === "anonymous" ? 401 : 403,
    );
  assert.equal(
    (
      await call(`/batches/${batch.id}/sign`, "POST", {
        version: batch.version,
        step: "prepared",
        image: png,
      })
    ).status,
    400,
  );
  let result = await call(`/batches/${batch.id}/sign`, "POST", {
    version: batch.version,
    step: "prepared",
  });
  assert.equal(result.status, 200);
  batch = result.body;
  assert.equal(batch.workflow.prepared.userId, 2);
  assert.equal(batch.workflow.prepared.image, png);
  assert.equal(batch.workflow.prepared.chopImage, PAYROLL_COMPANY_CHOP);
  assert.equal(batch.workflow.prepared.name, "QA Preparer");
  assert.equal(batch.workflow.prepared.position, "Payroll Executive");
  await pool.query("UPDATE users SET position = 'New position' WHERE id = 2");
  assert.equal(
    (await call(`/batches/${batch.id}`)).body.workflow.prepared.position,
    "Payroll Executive",
    "A later profile change must not alter a signed position",
  );
  await pool.query(
    "UPDATE users SET position = 'Payroll Executive' WHERE id = 2",
  );
  await call(sigPath, "PATCH", { image: null }, "admin", true);
  assert.equal(
    (await call(`/batches/${batch.id}`)).body.workflow.prepared.image,
    png,
    "Signed snapshot must survive depository removal",
  );
  assert.equal(
    (
      await call(`/batches/${batch.id}/sign`, "POST", {
        version: batch.version,
        step: "prepared",
      })
    ).status,
    409,
  );
  const races = await Promise.all([
    call(
      `/batches/${batch.id}/sign`,
      "POST",
      { version: batch.version, step: "reviewed" },
      "reviewer",
    ),
    call(
      `/batches/${batch.id}/sign`,
      "POST",
      { version: batch.version, step: "reviewed" },
      "reviewer",
    ),
  ]);
  assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
  batch = races.find((r) => r.status === 200).body;
  assert.equal(batch.workflow.reviewed.image, null);
  assert.equal(batch.workflow.reviewed.chopImage, PAYROLL_COMPANY_CHOP);
  assert.equal(batch.workflow.reviewed.name, "QA Reviewer");
  assert.equal(batch.workflow.reviewed.position, "HR Reviewer");
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/sign`,
        "POST",
        { version: batch.version, step: "approved" },
        "preparer",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/sign`,
        "POST",
        { version: batch.version, step: "approved" },
        "admin",
      )
    ).status,
    403,
    "Super admin still needs explicit Management role",
  );
  result = await call(
    `/batches/${batch.id}/sign`,
    "POST",
    { version: batch.version, step: "approved" },
    "manager",
  );
  assert.equal(result.status, 200);
  batch = result.body;
  assert.equal(batch.workflow.approved.userId, 4);
  assert.equal(batch.workflow.approved.position, "Managing Director");
  assert.equal(batch.workflow.approved.chopImage, PAYROLL_COMPANY_CHOP);
  assert.equal(batch.approvedBy, 4);
  assert.equal(
    getPayrollStatus({ ...rows[0], batchId: batch.id }, batch),
    "PENDING",
  );
  assert.ok(batch.records.every((row) => row.approvedBy === 4));
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/finalise`,
        "POST",
        { version: batch.version, expectedPaymentDate: "2026-11-05" },
        "manager",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/finalise`,
        "POST",
        { version: batch.version, expectedPaymentDate: "2026-02-30" },
        "hr",
      )
    ).status,
    400,
  );
  await pool.query(
    "UPDATE freelance_payroll_batches SET payment_date='2020-01-01' WHERE id=$1",
    [batch.id],
  );
  result = await call(
    `/batches/${batch.id}/finalise`,
    "POST",
    { version: batch.version, expectedPaymentDate: "2026-11-05" },
    "hr",
  );
  assert.equal(result.status, 200);
  batch = result.body;
  assert.equal(batch.paymentStatus, "PENDING");
  assert.equal(batch.paymentDate, "2020-01-01");
  assert.equal(batch.workflow.finalised.userId, 5);
  assert.equal(batch.workflow.finalised.expectedPaymentDate, "2026-11-05");
  assert.equal(
    getPayrollStatus({ ...rows[0], batchId: batch.id }, batch),
    "PENDING",
  );
  const project = data.categories.find(
    (category) => category.department === "Project",
  );
  const projectRows = await Promise.all(
    ["QA-PROJECT-1", "QA-PROJECT-2"].map((reference) =>
      call("/records", "POST", {
        ...input,
        reference,
        categoryId: project.id,
        scheduledPaymentDate: "2026-11-05",
      }),
    ),
  );
  assert.ok(projectRows.every((row) => row.status === 201));
  const naCategory = data.categories.find(
    ({ department }) => department === "NA",
  );
  const misc = await call("/records", "POST", {
    ...input,
    categoryId: naCategory.id,
    reference: "QA-EXCLUDED-NA",
    scheduledPaymentDate: "2026-11-05",
  });
  assert.equal(misc.status, 201);
  const orphan = await call("/records", "POST", {
    ...input,
    reference: "QA-UNMAPPED-CATEGORY",
    scheduledPaymentDate: "2026-11-05",
  });
  assert.equal(orphan.status, 201);
  // Simulate a legacy orphan in this disposable cluster. The live schema
  // normally prevents orphaned payroll categories with a foreign key.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      "UPDATE freelance_payroll SET category_id = 2147483647 WHERE id = $1",
      [orphan.body.id],
    );
    await client.query("COMMIT");
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  const reportFor = (department, status, date = "2026-11-05", role = "hr") =>
    call(
      `/batch-report?paymentDate=${date}&department=${department}&status=${status}`,
      "GET",
      undefined,
      role,
    );
  const operation = await reportFor("Operation", "PENDING");
  assert.equal(operation.status, 200);
  assert.deepEqual(
    operation.body.rows.map(({ id }) => id),
    rows.map(({ id }) => id),
  );
  assert.ok(operation.body.rows.every((row) => !("bankAccount" in row)));
  assert.equal(operation.body.contractorCount, 1);
  assert.equal(operation.body.total, 510);
  assert.ok(operation.body.rows.every((row) => row.department === "Operation"));
  assert.deepEqual(
    operation.body.unmapped.map(({ id, reference }) => ({ id, reference })),
    [{ id: orphan.body.id, reference: "QA-UNMAPPED-CATEGORY" }],
  );
  const projectReport = await reportFor("Project", "all");
  assert.equal(projectReport.status, 200);
  assert.equal(projectReport.body.contractorCount, 1);
  assert.equal(projectReport.body.total, 510);
  assert.ok(
    projectReport.body.rows.every((row) => row.department === "Project"),
  );
  assert.deepEqual(projectReport.body.unmapped, operation.body.unmapped);
  assert.deepEqual(
    new Set(projectReport.body.rows.map(({ id }) => id)),
    new Set(projectRows.map(({ body }) => body.id)),
  );
  assert.equal(
    (await reportFor("Project", "all", "2026-11-06")).body.rows.length,
    0,
  );
  assert.equal((await reportFor("Operation", "DONE")).body.rows.length, 0);
  assert.equal((await reportFor("Operation", "DONE")).body.unmapped.length, 0);
  assert.equal(
    (await reportFor("Operation", "PENDING", "2026-11-06")).body.unmapped
      .length,
    0,
  );
  const reclassifiedName = "QA Updated Reference Category";
  const editCategory = (category, name, department) =>
    call(
      `/categories/${category.id}`,
      "PUT",
      {
        version: category.version,
        input: { name, department },
      },
      "hr",
    );
  const reclassified = await editCategory(
    project,
    reclassifiedName,
    "Operation",
  );
  assert.equal(reclassified.status, 200);
  const movedOperation = await reportFor("Operation", "PENDING");
  assert.equal(movedOperation.body.total, 1020);
  assert.equal(movedOperation.body.contractorCount, 1);
  assert.deepEqual(
    movedOperation.body.rows
      .filter((row) => row.contract === reclassifiedName)
      .map(({ id }) => id)
      .sort(),
    projectRows.map(({ body }) => body.id).sort(),
  );
  assert.ok(
    movedOperation.body.rows.every((row) => row.department === "Operation"),
  );
  assert.equal((await reportFor("Project", "all")).body.rows.length, 0);
  assert.equal(
    (await editCategory(reclassified.body, project.name, "Project")).status,
    200,
  );
  assert.equal((await reportFor("Operation", "all", "2026-02-30")).status, 400);
  assert.equal((await reportFor("NA", "all")).status, 400);
  assert.equal(
    (await reportFor("Project", "all", "2026-11-05", "blocked")).status,
    403,
  );
  assert.deepEqual(
    (await call(`/batches/${batch.id}`)).body,
    batch,
    "Generating a report must be read-only",
  );
  // Simulate a historical batch auto-marked DONE on finalisation.
  await pool.query(
    "UPDATE freelance_payroll_batches SET payment_status='DONE' WHERE id=$1",
    [batch.id],
  );
  assert.equal(
    (await call(`/batches/${batch.id}`)).body.paymentStatus,
    "PENDING",
  );
  const confirmation = { version: batch.version, paymentDate: "2020-01-02" };
  const confirm = (role, payload = confirmation) =>
    call(`/batches/${batch.id}/confirm-payment`, "POST", payload, role);
  assert.equal((await confirm("manager")).status, 403);
  assert.equal((await confirm("viewer")).status, 403);
  assert.equal(
    (await confirm("hr", { ...confirmation, paymentDate: "2099-01-01" }))
      .status,
    400,
  );
  result = await confirm("hr");
  assert.equal(result.status, 200);
  batch = result.body;
  assert.equal(batch.paymentStatus, "DONE");
  assert.equal(batch.paymentDate, "2020-01-02");
  assert.equal(batch.workflow.paymentConfirmed.userId, roles.hr);
  assert.equal(
    batch.workflow.paymentConfirmed.previousPaymentDate,
    "2020-01-01",
  );
  assert.equal(
    (await confirm("hr", { ...confirmation, version: batch.version })).status,
    409,
  );
  assert.equal((await reportFor("Operation", "all")).body.rows.length, 0);
  assert.equal(
    (await reportFor("Operation", "DONE", "2020-01-02")).body.total,
    510,
  );
  assert.equal(
    getPayrollStatus({ ...rows[0], batchId: batch.id }, batch),
    "DONE",
  );
  console.log(
    "PASS: read-only date/status reports, live Reference Lists classification, NA exclusion, orphan warnings, reclassification, unique contractors, totals and explicit HR confirmation.",
  );
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/finalise`,
        "POST",
        { version: batch.version, expectedPaymentDate: "2026-11-06" },
        "hr",
      )
    ).status,
    409,
  );
  assert.deepEqual(
    batch.records.map((r) => r.grandTotal),
    rows.map((r) => r.grandTotal),
  );
  // Rejection is an audited terminal decision at the currently pending step.
  const rejectionSteps = ["prepared", "reviewed", "approved", "finalisation"];
  async function rejectionBatch(label, signedSteps = 0) {
    const row = (
      await call("/records", "POST", {
        ...input,
        reference: `QA-REJECTION-${label}`,
      })
    ).body;
    let value = (
      await call("/batches", "POST", {
        name: `QA Rejection ${label}`,
        approverId: roles.manager,
        reviewerId: roles.reviewer,
        entries: [{ id: row.id, version: row.version }],
      })
    ).body;
    for (let index = 0; index < signedSteps; index++) {
      const signed = await call(
        `/batches/${value.id}/sign`,
        "POST",
        { version: value.version, step: rejectionSteps[index] },
        ["preparer", "reviewer", "manager"][index],
      );
      assert.equal(signed.status, 200);
      value = signed.body;
    }
    return { row, value };
  }
  assert.equal(
    (
      await call(
        `/batches/${batch.id}/reject`,
        "POST",
        {
          version: batch.version,
          step: "finalisation",
          reason: "Already paid",
        },
        "hr",
      )
    ).status,
    409,
  );
  const early = await rejectionBatch("prepared");
  const rejectPath = `/batches/${early.value.id}/reject`;
  const rejectionPayload = {
    version: early.value.version,
    step: "prepared",
    reason: "  Hours do not match the submitted timesheet.  ",
  };
  for (const role of ["viewer", "blocked", "anonymous"])
    assert.equal(
      (await call(rejectPath, "POST", rejectionPayload, role)).status,
      role === "anonymous" ? 401 : 403,
    );
  for (const reason of ["", "   ", "x".repeat(2001)])
    assert.equal(
      (await call(rejectPath, "POST", { ...rejectionPayload, reason })).status,
      400,
    );
  assert.equal(
    (
      await call(
        rejectPath,
        "POST",
        { ...rejectionPayload, step: "approved" },
        "manager",
      )
    ).status,
    409,
  );
  const rejectRace = await Promise.all([
    call(rejectPath, "POST", rejectionPayload),
    call(rejectPath, "POST", rejectionPayload),
  ]);
  assert.deepEqual(
    rejectRace.map((result) => result.status).sort(),
    [200, 409],
  );
  const rejected = rejectRace.find((result) => result.status === 200).body;
  assert.equal(
    rejected.workflow.rejected.reason,
    rejectionPayload.reason.trim(),
  );
  assert.equal(rejected.workflow.rejected.userId, 2);
  assert.equal(rejected.workflow.rejected.name, "QA Preparer");
  assert.ok(rejected.workflow.rejected.rejectedAt);
  assert.equal(
    getPayrollStatus({ ...early.row, batchId: rejected.id }, rejected),
    "PENDING",
  );
  assert.equal(
    (
      await call(`/batches/${rejected.id}/sign`, "POST", {
        version: rejected.version,
        step: "prepared",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call(
        `/batches/${rejected.id}/finalise`,
        "POST",
        { version: rejected.version, expectedPaymentDate: "2026-11-15" },
        "hr",
      )
    ).status,
    409,
  );
  const reviewedReject = await rejectionBatch("reviewed", 1);
  const reviewRejected = await call(
    `/batches/${reviewedReject.value.id}/reject`,
    "POST",
    {
      version: reviewedReject.value.version,
      step: "reviewed",
      reason: "Please verify attendance.",
    },
    "reviewer",
  );
  assert.equal(reviewRejected.status, 200);
  assert.deepEqual(
    reviewRejected.body.workflow.prepared,
    reviewedReject.value.workflow.prepared,
  );
  const managementReject = await rejectionBatch("approved", 2);
  const managerRejection = {
    version: managementReject.value.version,
    step: "approved",
    reason: "Budget approval was not granted.",
  };
  assert.equal(
    (
      await call(
        `/batches/${managementReject.value.id}/reject`,
        "POST",
        managerRejection,
        "preparer",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        `/batches/${managementReject.value.id}/reject`,
        "POST",
        managerRejection,
        "manager",
      )
    ).status,
    200,
  );
  const hrReject = await rejectionBatch("finalisation", 3);
  const hrRejection = {
    version: hrReject.value.version,
    step: "finalisation",
    reason: "Payment details require correction.",
  };
  assert.equal(
    (
      await call(
        `/batches/${hrReject.value.id}/reject`,
        "POST",
        hrRejection,
        "manager",
      )
    ).status,
    403,
  );
  const finalRejected = await call(
    `/batches/${hrReject.value.id}/reject`,
    "POST",
    hrRejection,
    "hr",
  );
  assert.equal(finalRejected.status, 200);
  assert.equal(finalRejected.body.paymentStatus, "PENDING");
  assert.deepEqual(
    finalRejected.body.workflow.approved,
    hrReject.value.workflow.approved,
  );
  assert.equal(
    (
      await call(
        `/batches/${hrReject.value.id}/finalise`,
        "POST",
        {
          version: finalRejected.body.version,
          expectedPaymentDate: "2026-11-15",
        },
        "hr",
      )
    ).status,
    409,
  );
  console.log(
    "PASS: rejection reasons, actor/time audit, all four step permissions, concurrent rejection protection, blocked signing/payment, preserved signatures and Pending payment status after rejection.",
  );
  const assignment = await call(
    "/admin/users/3/payroll-signing",
    "PATCH",
    { isManagement: true, isPayrollHr: false },
    "admin",
    true,
  );
  assert.equal(assignment.status, 200);
  assert.equal(assignment.body.isManagement, true);

  const batchPath = (id) => `/batches/${id}`;
  const getBatch = async (id, role = "hr") => {
    const result = await call(batchPath(id), "GET", undefined, role);
    assert.equal(result.status, 200);
    return result.body;
  };
  const decide = async (value, step, role, reason) => {
    const action = reason ? "reject" : "sign";
    const result = await call(
      `${batchPath(value.id)}/${action}`,
      "POST",
      {
        version: value.version,
        step,
        ...(reason && { reason }),
      },
      role,
    );
    assert.equal(result.status, 200);
    return result.body;
  };
  const entryRefs = (entries) =>
    entries.map(({ id, version }) => ({ id, version }));
  const replacement = (source, entries = source.recovery.entries) => ({
    name: "QA Replacement",
    sourceBatchId: source.id,
    approverId: roles.reviewer,
    reviewerId: roles.preparer,
    entries: entryRefs(entries),
  });
  const resubmit = (payload, role = "hr") =>
    call("/batches", "POST", payload, role);
  const allSource = await getBatch(reviewRejected.body.id);
  assert.equal(allSource.recovery.entries.length, 1);
  assert.equal(allSource.recovery.entries[0].id, reviewedReject.row.id);
  assert.equal(
    (await getBatch(allSource.id, "reviewer")).recovery.entries.length,
    0,
  );
  assert.equal(
    (await resubmit(replacement(allSource), "reviewer")).status,
    403,
  );
  assert.equal(
    (await resubmit({ ...replacement(allSource), reviewerId: null })).status,
    400,
  );
  const allResults = await Promise.all([
    resubmit(replacement(allSource)),
    resubmit(replacement(allSource)),
  ]);
  assert.deepEqual(allResults.map(({ status }) => status).sort(), [201, 409]);
  const submitted = allResults.find(({ status }) => status === 201).body;
  assert.notEqual(submitted.id, allSource.id);
  assert.equal(submitted.sourceBatchId, allSource.id);
  assert.equal(submitted.preparedBy, "QA Hr");
  assert.equal(submitted.workflow.prepared.userId, roles.hr);
  assert.equal(submitted.workflow.prepared.signedAt, submitted.createdAt);
  assert.equal(submitted.workflow.assigned.reviewer.userId, roles.preparer);
  assert.equal(submitted.workflow.assigned.approver.userId, roles.reviewer);
  assert.equal(submitted.workflow.reviewed, undefined);
  assert.equal(submitted.workflow.approved, undefined);
  assert.equal(submitted.paymentStatus, "PENDING");
  const afterAll = await getBatch(allSource.id);
  assert.deepEqual(afterAll.recovery, {
    entries: [],
    replacementBatchIds: [submitted.id],
  });
  assert.deepEqual(afterAll.workflow, allSource.workflow);
  assert.deepEqual(afterAll.records, allSource.records);
  assert.equal(afterAll.version, allSource.version);
  assert.equal(
    (
      await call(
        `${batchPath(submitted.id)}/sign`,
        "POST",
        {
          version: submitted.version,
          step: "approved",
        },
        "reviewer",
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await call(
        `${batchPath(submitted.id)}/sign`,
        "POST",
        {
          version: submitted.version,
          step: "reviewed",
        },
        "reviewer",
      )
    ).status,
    403,
  );

  const repeated = await decide(
    submitted,
    "reviewed",
    "preparer",
    "Correct the rate.",
  );
  const repeatedSource = await getBatch(repeated.id);
  const [beforeCorrection] = repeatedSource.recovery.entries;
  const correction = await call(
    `/records/${beforeCorrection.id}`,
    "PUT",
    {
      version: beforeCorrection.version,
      input: {
        ...beforeCorrection.details,
        remark: "Rate verified",
        adjustment: 10,
      },
    },
    "hr",
  );
  assert.equal(correction.status, 200);
  assert.equal((await resubmit(replacement(repeatedSource))).status, 409);
  const secondResult = await resubmit(replacement(await getBatch(repeated.id)));
  assert.equal(secondResult.status, 201);
  const second = secondResult.body;
  assert.equal(second.sourceBatchId, repeated.id);
  assert.equal(second.records[0].grandTotal, correction.body.grandTotal);
  assert.deepEqual((await getBatch(repeated.id)).records, repeated.records);
  const reviewedAgain = await decide(second, "reviewed", "preparer");
  const approvedAgain = await decide(reviewedAgain, "approved", "reviewer");
  const finalisedAgain = await call(
    `${batchPath(second.id)}/finalise`,
    "POST",
    {
      version: approvedAgain.version,
      expectedPaymentDate: "2026-11-20",
    },
    "hr",
  );
  assert.equal(finalisedAgain.status, 200);
  assert.equal(finalisedAgain.body.workflow.finalised.userId, roles.hr);
  assert.equal(finalisedAgain.body.paymentStatus, "PENDING");
  assert.equal(
    (await resubmit(replacement(await getBatch(second.id), [correction.body])))
      .status,
    409,
  );

  const partialRows = [];
  for (let index = 0; index < 3; index++) {
    const result = await call("/records", "POST", {
      ...input,
      reference: `QA-PARTIAL-${index}`,
    });
    assert.equal(result.status, 201);
    partialRows.push(result.body);
  }
  const originalResult = await call("/batches", "POST", {
    name: "QA Selective Recovery",
    reviewerId: roles.reviewer,
    approverId: roles.manager,
    entries: entryRefs(partialRows),
  });
  assert.equal(originalResult.status, 201);
  const partialPrepared = await decide(
    originalResult.body,
    "prepared",
    "preparer",
  );
  const partialReviewed = await decide(partialPrepared, "reviewed", "reviewer");
  const partialRejected = await decide(
    partialReviewed,
    "approved",
    "manager",
    "Resubmit two corrected rows.",
  );
  const partialSource = await getBatch(partialRejected.id);
  assert.equal(partialSource.recovery.entries.length, 3);
  const chosen = partialSource.recovery.entries.slice(0, 2);
  const untouched = partialSource.recovery.entries[2];
  const omitted = await resubmit(
    replacement(partialSource, [chosen[0], correction.body]),
  );
  assert.equal(omitted.status, 409);
  assert.equal((await getBatch(partialSource.id)).recovery.entries.length, 3);
  const partialResult = await resubmit(replacement(partialSource, chosen));
  assert.equal(partialResult.status, 201);
  assert.deepEqual(
    partialResult.body.records.map(({ id }) => id),
    chosen.map(({ id }) => id),
  );
  const afterPartial = await getBatch(partialSource.id);
  assert.deepEqual(afterPartial.recovery.entries, [untouched]);
  assert.deepEqual(afterPartial.records, partialSource.records);
  assert.deepEqual(afterPartial.workflow, partialSource.workflow);
  const register = (await call("", "GET", undefined, "hr")).body.records;
  assert.equal(
    register.find(({ id }) => id === untouched.id).batchId,
    partialSource.id,
  );
  assert.equal(
    register.find(({ id }) => id === chosen[0].id).batchId,
    partialResult.body.id,
  );
  assert.equal(
    register.find(({ id }) => id === correction.body.id).recoverable,
    false,
  );
  assert.equal((await resubmit(replacement(afterPartial))).status, 201);
  const migration = await readFile(
    "lib/db/migrations/20261124_freelance_payroll_batch_recovery.sql",
    "utf8",
  );
  await pool.query(migration);
  assert.equal(
    (await getBatch(partialResult.body.id)).sourceBatchId,
    partialSource.id,
  );
  console.log(
    "PASS: rejected entries, select-all and selective recovery, reassignment, full workflow restart, correction, repeated rejection, approval rejection, immutable history, finalisation lock and concurrent claims.",
  );

  // Restore registered signature for the dedicated browser test's fresh batch.
  await call(sigPath, "PATCH", { image: png }, "admin", true);
  if (process.env.PAYROLL_WORKFLOW_BROWSER === "1") {
    const {
      manpowerId: _personId,
      categoryId: _categoryId,
      ...details
    } = input;
    const projectImport = await call("/import", "POST", {
      manpower: [],
      categories: [],
      records: [40, 60, 125].map((lumpSum, index) => ({
        categoryName: "Project",
        sourceKey: `qa-browser-project-${index}`,
        projectCode: index === 2 ? "P24-082" : "P24-081",
        workbookPayment: {
          status: index === 0 ? "DONE" : "PENDING",
          paymentDate: "2026-10-25",
        },
        details: {
          ...details,
          reference: `QA-BROWSER-PROJECT-${index}`,
          mode: "lump_sum",
          lumpSum,
          adjustment: 0,
          adjustment2: 0,
        },
      })),
    });
    assert.equal(projectImport.body.added, 3);
    const r = (
      await call("/records", "POST", { ...input, reference: "QA-POPUP" })
    ).body;
    const b = (
      await call("/batches", "POST", {
        name: "QA Popup Report",
        approverId: roles.manager,
        reviewerId: roles.reviewer,
        entries: [{ id: r.id, version: r.version }],
      })
    ).body;
    const rejectedRows = [];
    for (let index = 0; index < 3; index++) {
      const result = await call("/records", "POST", {
        ...input,
        reference: `QA-BROWSER-REJECT-${index + 1}`,
      });
      assert.equal(result.status, 201);
      rejectedRows.push(result.body);
    }
    const rejectBatch = (
      await call("/batches", "POST", {
        name: "QA Rejection Report",
        approverId: roles.manager,
        reviewerId: roles.reviewer,
        entries: entryRefs(rejectedRows),
      })
    ).body;
    const readyForRejection = await decide(rejectBatch, "prepared", "preparer");
    await decide(
      readyForRejection,
      "reviewed",
      "reviewer",
      "Correct the selected timesheets.",
    );
    const child = spawn(
      process.execPath,
      ["scripts/payroll-workflow.browser.mjs"],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          PAYROLL_QA_API: base,
          PAYROLL_QA_BATCH: String(b.id),
          PAYROLL_QA_ROW: String(r.id),
          PAYROLL_QA_REJECT_BATCH: String(rejectBatch.id),
        },
      },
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
  console.log(
    "PASS: super-admin signature depository and role assignment, raster validation, sequential signing, stored signature snapshots, fallback signatures, Management-only approval, HR-only finalisation, duplicate/concurrent/stale protection, expected payment dates and separate payment confirmation.",
  );
} finally {
  try {
    if (server) await new Promise((r) => server.close(r));
    await pool.end();
  } finally {
    delete globalThis.__workflowDb;
    await testDatabase.close();
  }
}
