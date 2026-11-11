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
    "REPORTED",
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
    "APPROVED",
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
  assert.equal(batch.paymentStatus, "DONE");
  assert.equal(batch.paymentDate, "2026-11-05");
  assert.equal(batch.workflow.finalised.userId, 5);
  assert.equal(
    getPayrollStatus({ ...rows[0], batchId: batch.id }, batch),
    "PAID",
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
    "REJECTED",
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
    "PASS: rejection reasons, actor/time audit, all four step permissions, concurrent rejection protection, blocked signing/payment, preserved signatures and Rejected register status.",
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
  // Restore registered signature for the dedicated browser test's fresh batch.
  await call(sigPath, "PATCH", { image: png }, "admin", true);
  if (process.env.PAYROLL_WORKFLOW_BROWSER === "1") {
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
    const rejectRow = (
      await call("/records", "POST", {
        ...input,
        reference: "QA-BROWSER-REJECT",
      })
    ).body;
    const rejectBatch = (
      await call("/batches", "POST", {
        name: "QA Rejection Report",
        approverId: roles.manager,
        reviewerId: roles.reviewer,
        entries: [{ id: rejectRow.id, version: rejectRow.version }],
      })
    ).body;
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
          PAYROLL_QA_REJECT_ROW: String(rejectRow.id),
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
    "PASS: super-admin signature depository and role assignment, raster validation, sequential signing, stored signature snapshots, fallback signatures, Management-only approval, HR-only finalisation, duplicate/concurrent/stale protection, payment-date override and automatic Paid status.",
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
