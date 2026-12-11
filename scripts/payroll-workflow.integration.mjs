/** Isolated local PostgreSQL/HTTP checks. Never connects to the application DB. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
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
    loader: { ".jpeg": "dataurl" },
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
    payrollHours,
    PAYROLL_COMPANY_CHOP,
  } = mod.exports;
  const config = dbRequire("drizzle-orm/pg-core").getTableConfig(usersTable);
  await pool.query(
    `CREATE TABLE users (${config.columns.map((c) => `"${c.name}" ${c.getSQLType()}`).join(",")}, PRIMARY KEY(id))`,
  );
  const migrationUrl = new URL(testDatabase.url);
  migrationUrl.searchParams.set("options", `-c search_path=${schema}`);
  const migrationEnv = { ...process.env, APP_DATABASE_URL: migrationUrl.href };
  const migrationScript = "scripts/migrate-freelance-payroll.mjs";
  execFileSync(process.execPath, [migrationScript], { env: migrationEnv });
  execFileSync(process.execPath, [migrationScript, "--check"], {
    env: migrationEnv,
  });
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
    if (e.cause?.message !== "QA release failure") console.error(e);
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
  const payslipPath = (id) => `/records/${id}/payslip`;
  const fetchPayslip = (id, method = "GET", role = "hr") =>
    fetch(`${base}/hr-administration/payroll${payslipPath(id)}`, {
      method,
      headers: { "x-qa-role": role },
    });
  const pdfText = (input) =>
    execFileSync("pdftotext", ["-layout", "-", "-"], {
      input,
      encoding: "utf8",
    });
  async function createBatch(payload, role = "preparer") {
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
  // A deployment can serve requests before the matching migration is applied.
  await pool.query(
    "ALTER TABLE freelance_project_codes RENAME TO unready_project_codes",
  );
  assert.equal((await call()).status, 503);
  assert.equal((await call("/batch-report")).status, 503);
  await pool.query(
    "ALTER TABLE unready_project_codes RENAME TO freelance_project_codes",
  );
  assert.equal((await call()).status, 200);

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
    payPeriodStart: "2026-09-25",
    payPeriodEnd: "2026-10-24",
  };
  const { payPeriodStart: _start, payPeriodEnd: _end, ...undated } = input;
  assert.equal((await call("/records", "POST", undated)).status, 400);
  assert.equal(
    (await call("/records", "POST", { ...input, payPeriodEnd: "2026-09-24" }))
      .status,
    400,
  );
  const rows = [];
  for (let i = 0; i < 2; i++) {
    const r = await call("/records", "POST", {
      ...input,
      reference: "QA-WORKFLOW-" + i,
      ...(i === 1 && {
        mode: "lump_sum",
        lumpSum: 260,
        adjustmentDescription: "Approved expenses",
      }),
    });
    assert.equal(r.status, 201);
    rows.push(r.body);
  }
  assert.equal((await fetchPayslip(rows[0].id, "POST")).status, 409);
  assert.equal((await fetchPayslip(rows[0].id)).status, 409);
  let created = await createBatch({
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
  const doneOverlap = await call("/records", "POST", {
    ...rows[0].details,
    year: 2026,
    month: 12,
    payPeriodStart: "2026-10-01",
    payPeriodEnd: "2026-10-15",
  });
  assert.equal(doneOverlap.status, 409);
  assert.deepEqual(doneOverlap.body.entryDuplicateWarning.matches[0].overlap, {
    payPeriodStart: input.payPeriodStart,
    payPeriodEnd: input.payPeriodEnd,
    year: 2026,
    month: 10,
    status: "DONE",
  });
  assert.equal((await fetchPayslip(rows[0].id)).status, 404);
  assert.equal((await fetchPayslip(rows[0].id, "POST", "manager")).status, 403);
  const [issued, repeatedIssuance] = await Promise.all([
    fetchPayslip(rows[0].id, "POST"),
    fetchPayslip(rows[0].id, "POST"),
  ]);
  assert.equal(issued.status, 200);
  assert.equal(repeatedIssuance.status, 200);
  assert.equal(issued.headers.get("content-type"), "application/pdf");
  assert.equal(issued.headers.get("cache-control"), "private, no-store");
  assert.match(issued.headers.get("content-disposition"), /-v1\.pdf/);
  const originalPayslip = Buffer.from(await issued.arrayBuffer());
  assert.deepEqual(
    Buffer.from(await repeatedIssuance.arrayBuffer()),
    originalPayslip,
  );
  const savedPayslip = await fetchPayslip(rows[0].id);
  assert.deepEqual(
    Buffer.from(await savedPayslip.arrayBuffer()),
    originalPayslip,
  );
  const hourlyText = pdfText(originalPayslip);
  for (const required of [
    "Lenog Sdn Bhd",
    "Batu Arang",
    person.name,
    person.nric,
    person.bankAccount,
    "25/09/2026 – 24/10/2026",
    "02/01/2020",
    rows[0].details.reference,
    "Hourly (1.0x)",
    "Hourly (1.5x)",
    "Hourly (2.0x)",
    "Final Amount Paid",
    "255.00",
  ])
    assert.ok(hourlyText.includes(required), required);
  assert.doesNotMatch(
    hourlyText,
    /05\/11\/2026|EPF|SOCSO|EIS|PCB|QA-WORKFLOW-1|510\.00/,
  );
  assert.equal(
    (await call("", "GET", undefined, "hr")).body.records.find(
      ({ id }) => id === rows[0].id,
    ).payslip.status,
    "current",
  );
  const issuedLump = await fetchPayslip(rows[1].id, "POST");
  assert.equal(issuedLump.status, 200);
  const lumpText = pdfText(Buffer.from(await issuedLump.arrayBuffer()));
  assert.match(lumpText, /Lump Sum/);
  assert.match(lumpText, /Approved expenses/);
  assert.match(lumpText, /02\/01\/2020/);
  assert.match(lumpText, /Final Amount Paid +255\.00/);
  assert.doesNotMatch(lumpText, /Working Hours|Hourly|QA-WORKFLOW-0|510\.00/);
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
      await createBatch({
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
  const resubmit = (payload, role = "hr") => createBatch(payload, role);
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
  const originalResult = await createBatch({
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

  async function addAuditPerson(name, nric, bank = {}) {
    const result = await call("/manpower", "POST", {
      ...person,
      name,
      nric,
      ...bank,
      id: undefined,
      version: undefined,
    });
    assert.equal(result.status, 201);
    return result.body;
  }
  async function addAuditRow(manpower, reference, details = {}) {
    const result = await call("/records", "POST", {
      ...input,
      manpowerId: manpower.id,
      name: manpower.name,
      nric: manpower.nric,
      reference,
      scheduledPaymentDate: "2026-12-17",
      month: 12,
      ...details,
    });
    assert.equal(result.status, 201);
    return result.body;
  }
  const payloadFor = (name, entries) => ({
    name,
    approverId: roles.manager,
    reviewerId: null,
    entries: entryRefs(entries),
  });
  const requestBatch = (payload, role = "hr") =>
    call("/batches", "POST", payload, role);
  const getRegister = async () => (await call("", "GET", undefined, "hr")).body;
  const closeBatch = (batch, action, role = "hr", extra = {}) =>
    call(
      `${batchPath(batch.id)}/close`,
      "POST",
      {
        version: batch.version,
        action,
        reason: "Correct the selected manpower",
        ...extra,
      },
      role,
    );
  const scope = {
    categoryId: input.categoryId,
    reference: "QA-GROUP-C26-016",
    year: 2026,
    month: 7,
  };
  {
    // A group owns individual register records while payment batches retain snapshots.
    const groupPeople = await Promise.all(
      Array.from({ length: 7 }, (_, i) =>
        addAuditPerson(`QA Group Contractor ${i + 1}`, `QA-GROUP-ID-${i + 1}`, {
          bankName: `Synthetic Bank ${i + 1}`,
          bankAccount: `0000000000${i + 1}`,
        }),
      ),
    );
    const inputs = groupPeople.map((person, i) => ({
      ...input,
      ...scope,
      manpowerId: person.id,
      name: person.name,
      nric: person.nric,
      bankName: `Synthetic Bank ${i + 1}`,
      bankAccount: `0000000000${i + 1}`,
      mode: i < 2 ? "lump_sum" : "hourly",
      lumpSum: i === 0 ? 2000 : 1500,
      rate: 20 + i,
      hours1: 10 + i,
      hours15: 2.5,
      hours2: 1,
      adjustment: i + 1,
      adjustmentDescription: "Approved expenses",
      adjustment2: -3,
      remark: `Group payment note ${i + 1}`,
      scheduledPaymentDate: "2026-07-05",
    }));
    const payload = {
      scope,
      entries: inputs.slice(0, 5).map((input) => ({ input })),
    };
    assert.equal(
      (await call("/groups", "POST", payload, "viewer")).status,
      403,
    );
    assert.equal(
      (await call("/groups", "POST", payload, "blocked")).status,
      403,
    );
    const duplicate = await call("/groups", "POST", {
      ...payload,
      entries: [...payload.entries, payload.entries[0]],
    });
    assert.equal(duplicate.status, 409);
    assert.equal(
      duplicate.body.entryDuplicateWarning.matches[0].grandTotal,
      "1998.00",
    );
    assert.ok(
      !(await getRegister()).groups.some(
        (group) => group.reference === scope.reference,
      ),
    );
    const races = await Promise.all([
      call("/groups", "POST", payload),
      call("/groups", "POST", payload),
    ]);
    assert.deepEqual(races.map(({ status }) => status).sort(), [201, 409]);
    assert.match(
      races.find(({ status }) => status === 409).body.error,
      /Open the existing group/,
    );
    const groupId = races.find(({ status }) => status === 201).body.id;
    const groupPath = `/groups/${groupId}`;
    const groupRows = async () =>
      (await getRegister()).records
        .filter((record) => record.groupId === groupId)
        .sort((a, b) => a.id - b.id);
    const originals = await groupRows();
    assert.equal(originals.length, 5);
    assert.deepEqual(
      originals.map((row) => row.details),
      inputs.slice(0, 5),
    );
    assert.deepEqual(
      originals.map((row) => row.grandTotal),
      ["1998.00", "1499.00", "390.50", "432.25", "476.00"],
    );
    assert.deepEqual(
      originals.map((row) => payrollHours(row.details)),
      [
        ["-", "-", "-"],
        ["-", "-", "-"],
        ["12", "2.5", "1"],
        ["13", "2.5", "1"],
        ["14", "2.5", "1"],
      ],
    );
    const alias = await addAuditPerson("QA Group Alias", "QA GROUP ID 1");
    const manualDuplicate = await call("/records", "POST", {
      ...inputs[0],
      reference: scope.reference.toLowerCase(),
      manpowerId: alias.id,
      nric: alias.nric,
    });
    assert.equal(manualDuplicate.status, 409);
    assert.equal(
      manualDuplicate.body.entryDuplicateWarning.matches[0].entryId,
      originals[0].id,
    );
    const {
      categoryId: _category,
      manpowerId: _person,
      payPeriodStart: _start,
      payPeriodEnd: _end,
      ...importDetails
    } = inputs[0];
    const importedDuplicate = await call("/import", "POST", {
      manpower: [],
      categories: [],
      records: [
        {
          sourceKey: "qa-existing-group-overlap",
          categoryName: originals[0].categoryName,
          details: importDetails,
        },
      ],
    });
    assert.equal(importedDuplicate.status, 409);
    assert.equal(
      importedDuplicate.body.entryDuplicateWarning.matches[0].entryId,
      originals[0].id,
    );
    const legacy = await addAuditRow(
      groupPeople[6],
      scope.reference,
      inputs[6],
    );
    const existingEntry = ({ id, details }) => ({ id, input: details });
    const groupUpdate = (rows, entries = rows.map(existingEntry)) =>
      call(groupPath, "PUT", { scope, base: entryRefs(rows), entries }, "hr");
    const legacyDuplicate = await groupUpdate(originals, [
      ...originals.map(existingEntry),
      { input: inputs[6] },
    ]);
    assert.equal(legacyDuplicate.status, 409);
    assert.equal(
      legacyDuplicate.body.entryDuplicateWarning.matches[0].entryId,
      legacy.id,
    );
    const newer = [...originals.map(existingEntry), { input: inputs[5] }];
    assert.equal((await groupUpdate(originals, newer)).status, 200);
    assert.equal((await groupUpdate(originals, newer)).status, 409);
    const six = await groupRows();
    assert.equal(six.length, 6);
    assert.deepEqual(six.slice(0, 5), originals);
    const editedInputs = six.map(existingEntry);
    editedInputs[2].input = {
      ...editedInputs[2].input,
      bankAccount: "000999",
      rate: 32,
      hours15: 3.5,
      adjustment: 10,
      remark: "Corrected timesheet",
    };
    editedInputs.splice(1, 1);
    assert.equal((await groupUpdate(six, editedInputs)).status, 200);
    const editedGroup = await groupRows();
    assert.equal(editedGroup.length, 5);
    const revisedGroupRow = editedGroup[1];
    assert.equal(revisedGroupRow.id, originals[2].id);
    assert.equal(revisedGroupRow.details.bankAccount, "000999");
    assert.equal(revisedGroupRow.details.remark, "Corrected timesheet");
    assert.deepEqual(payrollHours(revisedGroupRow.details), ["12", "3.5", "1"]);
    assert.equal(revisedGroupRow.grandTotal, "623.00");
    assert.deepEqual(
      [editedGroup[0], ...editedGroup.slice(2)],
      [six[0], ...six.slice(3)],
    );
    const savedPaymentGroup = await requestBatch(
      payloadFor("QA Group Payment", [revisedGroupRow]),
    );
    assert.equal(savedPaymentGroup.status, 201);
    const groupedBatch = savedPaymentGroup.body;
    const pendingGroup = await groupRows();
    assert.equal(pendingGroup[1].batchId, groupedBatch.id);
    assert.equal(
      (
        await groupUpdate(
          pendingGroup,
          pendingGroup.filter((_, i) => i !== 1).map(existingEntry),
        )
      ).status,
      409,
    );
    const lockedEdits = pendingGroup.map(existingEntry);
    lockedEdits[1].input = { ...lockedEdits[1].input, adjustment: 0 };
    assert.equal((await groupUpdate(pendingGroup, lockedEdits)).status, 409);
    assert.equal(
      (
        await groupUpdate(pendingGroup, [
          ...pendingGroup.map(existingEntry),
          { input: inputs[1] },
        ])
      ).status,
      200,
    );
    const preparedGroup = await decide(groupedBatch, "prepared", "hr");
    const rejectedGroup = await decide(
      preparedGroup,
      "approved",
      "manager",
      "Validate the grouped payment remarks.",
    );
    const recoverable = await groupRows();
    assert.equal(recoverable[1].recoverable, true);
    const revised = recoverable.map(existingEntry);
    revised[1].input = {
      ...revised[1].input,
      remark: "Reviewed group revision",
    };
    assert.equal((await groupUpdate(recoverable, revised)).status, 200);
    assert.deepEqual(
      (await getBatch(rejectedGroup.id)).records,
      groupedBatch.records,
    );
    const correctedGroupRows = await groupRows();
    const replacementGroup = await requestBatch({
      ...payloadFor("QA Group Payment Revision", [correctedGroupRows[1]]),
      sourceBatchId: rejectedGroup.id,
      reviewerId: roles.reviewer,
    });
    // The existing batch duplicate check also applies to a rejected group's revision.
    assert.equal(replacementGroup.status, 409);
    assert.ok(replacementGroup.body.duplicateWarning?.canProceed);
    const acceptedGroup = await requestBatch({
      ...payloadFor("QA Group Payment Revision", [correctedGroupRows[1]]),
      sourceBatchId: rejectedGroup.id,
      reviewerId: roles.reviewer,
      duplicateOverride: {
        token: replacementGroup.body.duplicateWarning.token,
        reason: "Confirmed revision of rejection",
      },
    });
    assert.equal(acceptedGroup.status, 201);
    assert.equal(
      acceptedGroup.body.records[0].details.remark,
      "Reviewed group revision",
    );
    const reviewedGroup = await decide(
      acceptedGroup.body,
      "reviewed",
      "reviewer",
    );
    const approvedGroup = await decide(reviewedGroup, "approved", "manager");
    const finalisedGroup = await call(
      `${batchPath(approvedGroup.id)}/finalise`,
      "POST",
      {
        version: approvedGroup.version,
        expectedPaymentDate: "2026-07-30",
      },
      "hr",
    );
    assert.equal(finalisedGroup.status, 200);
    const paidGroup = await call(
      `${batchPath(approvedGroup.id)}/confirm-payment`,
      "POST",
      {
        version: finalisedGroup.body.version,
        paymentDate: "2026-07-30",
      },
      "hr",
    );
    assert.equal(paidGroup.status, 200);
    const paidRows = await groupRows();
    assert.equal(paidRows[1].batchId, approvedGroup.id);
    const correctedRow = paidRows[1];
    const issuedCorrection = await fetchPayslip(correctedRow.id, "POST");
    assert.equal(issuedCorrection.status, 200);
    const originalText = pdfText(
      Buffer.from(await issuedCorrection.arrayBuffer()),
    );
    assert.ok(originalText.includes(correctedRow.details.name));
    assert.ok(originalText.includes(correctedRow.details.bankAccount));

    // A directory update leaves the paid snapshot and issued PDF intact.
    await pool.query(
      "UPDATE freelance_manpower SET bank_account='UPDATED-DIRECTORY' WHERE id=$1",
      [correctedRow.details.manpowerId],
    );
    assert.equal(
      pdfText(
        Buffer.from(await (await fetchPayslip(correctedRow.id)).arrayBuffer()),
      ),
      originalText,
    );
    await pool.query(
      "UPDATE freelance_manpower SET bank_account=$2 WHERE id=$1",
      [correctedRow.details.manpowerId, groupPeople[2].bankAccount],
    );

    // Simulate an authorised correction to the stored working period.
    await pool.query(
      "UPDATE freelance_payroll SET details=jsonb_set(details, '{payPeriodStart}', to_jsonb($2::text)) WHERE id=$1",
      [correctedRow.id, "2026-09-26"],
    );
    assert.deepEqual((await groupRows())[1].payslip, {
      status: "outdated",
      version: 1,
    });
    assert.equal((await fetchPayslip(correctedRow.id)).status, 409);
    const regenerated = await fetchPayslip(correctedRow.id, "POST");
    assert.equal(regenerated.status, 200);
    assert.match(regenerated.headers.get("content-disposition"), /-v2\.pdf/);
    assert.match(
      pdfText(Buffer.from(await regenerated.arrayBuffer())),
      /26\/09\/2026 – 24\/10\/2026/,
    );
    assert.deepEqual((await groupRows())[1].payslip, {
      status: "current",
      version: 2,
    });
    const history = await pool.query(
      "SELECT version FROM freelance_payroll_payslips WHERE payroll_id=$1 ORDER BY version",
      [correctedRow.id],
    );
    assert.deepEqual(history.rows, [{ version: 1 }, { version: 2 }]);
    console.log(
      "PASS: individual hourly and lump sum PDF data, actual payment dates, protected downloads, idempotent generation, historical snapshots and versioned regeneration.",
    );
    console.log(
      "PASS: five-person group, independent amounts and banking, sixth entry, edits/removal, stale writes, duplicate prevention, locked payments and rejected group revision through payment confirmation.",
    );
  }
  {
    const projectCategory = data.categories.find(
      ({ name }) => name === "Project",
    );
    const date = "2026-11-05";
    const shared = {
      ...input,
      categoryId: projectCategory.id,
      reference: "P26-015",
      month: 11,
      scheduledPaymentDate: date,
      mode: "lump_sum",
      lumpSum: 500,
      adjustment: 20,
      adjustment2: -20,
    };
    const save = (details) => call("/records", "POST", details);
    const first = await save(shared);
    assert.equal(first.status, 201);
    const later = await save({
      ...shared,
      scheduledPaymentDate: "2026-11-15",
      payPeriodStart: "2026-10-25",
      payPeriodEnd: "2026-11-04",
      adjustment: 25,
    });
    assert.equal(later.status, 201);
    const adjusted = await save({
      ...shared,
      payPeriodStart: "2026-11-05",
      payPeriodEnd: "2026-11-15",
      adjustment2: -15,
    });
    assert.equal(adjusted.status, 201);
    const contract = {
      ...shared,
      categoryId: scope.categoryId,
      reference: "C26-015",
    };
    assert.equal((await save(contract)).status, 201);
    assert.equal(
      (
        await save({
          ...contract,
          payPeriodStart: "2026-10-25",
          payPeriodEnd: "2026-11-04",
          scheduledPaymentDate: "2026-11-15",
        })
      ).status,
      201,
    );

    const other = await addAuditPerson(shared.name, "QA-DISTINCT-CONTRACTOR");
    assert.equal(
      (await save({ ...shared, manpowerId: other.id, nric: other.nric }))
        .status,
      201,
    );
    const exact = { ...shared, month: 10, lumpSum: 510, adjustment: 10 };
    const beforeWarning = (await getRegister()).records;
    const attempt = await save(exact);
    assert.equal(attempt.status, 409);
    assert.deepEqual(attempt.body.entryDuplicateWarning.matches, [
      {
        entryId: first.body.id,
        name: shared.name,
        code: shared.reference,
        grandTotal: "500.00",
        overlap: {
          payPeriodStart: shared.payPeriodStart,
          payPeriodEnd: shared.payPeriodEnd,
          year: 2026,
          month: 11,
          status: "PENDING",
        },
      },
    ]);
    assert.deepEqual((await getRegister()).records, beforeWarning);
    const confirmed = await save({
      ...exact,
      duplicateConfirmation: attempt.body.entryDuplicateWarning.token,
    });
    assert.equal(confirmed.status, 201);
    assert.equal(confirmed.body.grandTotal, "500.00");
    assert.deepEqual(
      (await getRegister()).records.filter(
        ({ id }) => id !== confirmed.body.id,
      ),
      beforeWarning,
    );

    const edit = {
      version: later.body.version,
      input: {
        ...later.body.details,
        payPeriodEnd: "2026-11-05",
        scheduledPaymentDate: date,
      },
    };
    const update = await call(`/records/${later.body.id}`, "PUT", edit);
    assert.equal(update.status, 409);
    assert.equal(
      update.body.entryDuplicateWarning.matches[0].entryId,
      adjusted.body.id,
    );
    const savedEdit = await call(`/records/${later.body.id}`, "PUT", {
      ...edit,
      duplicateConfirmation: update.body.entryDuplicateWarning.token,
    });
    assert.equal(savedEdit.status, 200);

    const batch1 = await requestBatch(
      payloadFor("QA First Payment", [first.body]),
    );
    assert.equal(batch1.status, 201);
    const batch2 = await requestBatch(
      payloadFor("QA Adjusted Payment", [savedEdit.body]),
    );
    assert.equal(batch2.status, 201);
    assert.equal(batch1.body.records[0].id, first.body.id);
    assert.equal(batch2.body.records[0].id, later.body.id);

    const separatePeriod = await save({
      ...shared,
      month: 12,
      payPeriodStart: "2026-11-16",
      payPeriodEnd: "2026-11-30",
    });
    assert.equal(separatePeriod.status, 201);
    assert.equal(
      (
        await requestBatch(
          payloadFor("QA Separate Working Period", [separatePeriod.body]),
        )
      ).status,
      201,
    );
    assert.equal((await save({ ...shared, reference: "P26-016" })).status, 201);
    assert.equal(
      (await save({ ...shared, categoryId: scope.categoryId })).status,
      201,
    );

    const { manpowerId, categoryId, payPeriodStart, payPeriodEnd, ...details } =
      shared;
    const workbook = (records) =>
      call("/import", "POST", { manpower: [], categories: [], records });
    const source = {
      categoryName: projectCategory.name,
      sourceKey: "qa-multiple-workbook-payments",
      projectCode: shared.reference,
      details: {
        ...details,
        reference: "QA-WORKBOOK-REF",
        scheduledPaymentDate: "2026-11-19",
      },
    };
    const secondSource = {
      ...source,
      details: { ...source.details, scheduledPaymentDate: "2026-11-25" },
    };
    assert.equal((await workbook([source])).body.added, 1);
    assert.equal((await workbook([secondSource])).body.added, 1);
    assert.equal((await workbook([secondSource])).body.skipped, 1);
    const importPayload = {
      manpower: [],
      categories: [],
      records: [
        {
          ...source,
          sourceKey: "qa-workbook-nonmatch",
          details: { ...source.details, scheduledPaymentDate: "2026-11-30" },
        },
        {
          ...source,
          sourceKey: "qa-workbook-match",
          details: { ...details, reference: "QA-DIFFERENT-REF" },
        },
      ],
    };
    const beforeImport = (await getRegister()).records;
    const importWarning = await call("/import", "POST", importPayload);
    assert.equal(importWarning.status, 409);
    assert.ok(
      importWarning.body.entryDuplicateWarning.matches.some(
        ({ entryId }) => entryId === first.body.id,
      ),
    );
    assert.deepEqual((await getRegister()).records, beforeImport);
    const importConfirmed = await call("/import", "POST", {
      ...importPayload,
      duplicateConfirmation: importWarning.body.entryDuplicateWarning.token,
    });
    assert.equal(importConfirmed.status, 200);
    assert.equal(importConfirmed.body.added, 2);
    const historicalReference = "QA-HISTORICAL-NO-PAY-PERIOD";
    const historicalImport = await workbook([
      {
        categoryName: projectCategory.name,
        sourceKey: "qa-done-without-working-dates",
        workbookPayment: { status: "DONE", paymentDate: "2026-11-21" },
        details: {
          ...details,
          reference: historicalReference,
          scheduledPaymentDate: null,
        },
      },
    ]);
    assert.equal(historicalImport.body.added, 1);
    const historical = (await getRegister()).records.find(
      ({ details }) => details.reference === historicalReference,
    );
    assert.equal(historical.details.payPeriodStart, undefined);
    const historicalPdf = await fetchPayslip(historical.id, "POST");
    assert.equal(historicalPdf.status, 200);
    const historicalText = pdfText(
      Buffer.from(await historicalPdf.arrayBuffer()),
    );
    assert.match(historicalText, /Pay Period +Not recorded/);
    assert.match(historicalText, /Payment Date +21\/11\/2026/);
    console.log(
      "PASS: distinct contractor payments save across project and contract codes, exact payments require confirmation on create/update/import, and separate payment IDs can be batched independently.",
    );
  }
  {
    const deletionPerson = await addAuditPerson(
      "QA Deletion Contractor",
      "QA-DELETE-991",
    );
    const alternateIdentity = await addAuditPerson(
      "QA Alternate Directory Entry",
      "QA DELETE 991",
    );
    const otherPerson = await addAuditPerson(
      "QA Other Contractor",
      "QA-OTHER-992",
    );
    const deletionCategory = data.categories.find(
      ({ name }) => name === "Project",
    );
    const first = await addAuditRow(deletionPerson, "QA-DELETE-ORIGINAL", {
      categoryId: deletionCategory.id,
    });
    const second = await addAuditRow(deletionPerson, "QA-DELETE-SECOND");
    await pool.query(
      "UPDATE freelance_payroll SET details = jsonb_set(details, '{projectCode}', to_jsonb($1::text)) WHERE id = $2",
      ["P26-991", first.id],
    );
    const distinct = await addAuditRow(
      alternateIdentity,
      "QA-DUPLICATE-MANPOWER",
      {
        scheduledPaymentDate: "2026-12-18",
        adjustment: 99,
      },
    );
    const unrelated = await addAuditRow(otherPerson, "QA-UNRELATED");
    const originalResultForDeletion = await requestBatch(
      payloadFor("QA Delete Batch", [first, second]),
    );
    assert.equal(originalResultForDeletion.status, 201);
    const deleting = originalResultForDeletion.body;
    const unrelatedResult = await requestBatch(
      payloadFor("QA Unrelated Batch", [unrelated]),
    );
    assert.equal(unrelatedResult.status, 201);
    const protectedId = unrelatedResult.body.id;
    const beforeDelete = await getRegister();
    const findRow = (data, target) =>
      data.records.find((row) => row.id === target.id);
    assert.equal(findRow(beforeDelete, first).batchId, deleting.id);
    const allocated = await requestBatch(
      payloadFor("QA Cannot Reallocate", [findRow(beforeDelete, first)]),
    );
    assert.equal(allocated.status, 409);
    assert.equal(allocated.body.duplicateWarning.canProceed, false);
    assert.ok(
      allocated.body.duplicateWarning.matches.some(
        (match) => match.allocated && match.batchId === deleting.id,
      ),
    );
    assert.equal(
      (await requestBatch(payloadFor("QA Separate Payment", [distinct])))
        .status,
      201,
    );
    const exactInput = {
      ...first.details,
      manpowerId: alternateIdentity.id,
      name: alternateIdentity.name,
      nric: alternateIdentity.nric,
    };
    const exactWarning = await call("/records", "POST", exactInput);
    assert.equal(exactWarning.status, 409);
    const exactSaved = await call("/records", "POST", {
      ...exactInput,
      duplicateConfirmation: exactWarning.body.entryDuplicateWarning.token,
    });
    assert.equal(exactSaved.status, 201);
    const comparePayload = payloadFor("QA Warn on Exact Payment", [
      exactSaved.body,
    ]);
    const activeWarning = await requestBatch(comparePayload);
    assert.equal(activeWarning.status, 409);
    assert.equal(activeWarning.body.duplicateWarning.canProceed, true);
    const activeMatch = activeWarning.body.duplicateWarning.matches.find(
      (match) => match.existing.entryId === first.id,
    );
    assert.equal(activeMatch.status, "Pending");
    assert.equal(activeMatch.existing.projectCode, "P26-991");
    assert.deepEqual(activeMatch.differences, ["Project code"]);
    assert.equal((await closeBatch(deleting, "deleted", "viewer")).status, 403);
    assert.equal(
      (await closeBatch(deleting, "deleted", "preparer")).status,
      403,
    );
    assert.equal(
      (await closeBatch(deleting, "deleted", "hr", { reason: " " })).status,
      400,
    );
    assert.equal((await closeBatch(batch, "deleted", "admin")).status, 409);

    // Fail the register update after the batch update to exercise rollback.
    await pool.query(`CREATE FUNCTION refuse_qa_release() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'QA release failure'; END; $$;
    CREATE TRIGGER refuse_qa_release BEFORE UPDATE OF batch_id ON freelance_payroll
    FOR EACH ROW WHEN (OLD.id = ${first.id} AND NEW.batch_id IS NULL)
    EXECUTE FUNCTION refuse_qa_release();`);
    try {
      assert.equal((await closeBatch(deleting, "deleted")).status, 500);
      assert.equal(findRow(await getRegister(), first).batchId, deleting.id);
      assert.equal((await getBatch(deleting.id)).workflow.closure, undefined);
    } finally {
      await pool.query(
        "DROP TRIGGER refuse_qa_release ON freelance_payroll; DROP FUNCTION refuse_qa_release()",
      );
    }
    const deleted = await closeBatch(deleting, "deleted");
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.workflow.closure.userId, roles.hr);
    assert.ok(Date.parse(deleted.body.workflow.closure.at));
    assert.deepEqual((await getBatch(deleting.id)).records, deleting.records);
    assert.equal(
      (await call("/batches/history")).body[0].closure.reason,
      "Correct the selected manpower",
    );
    assert.equal(
      (
        await call(`${batchPath(deleting.id)}/sign`, "POST", {
          version: deleted.body.version,
          step: "prepared",
        })
      ).status,
      409,
    );
    const releasedRegister = await getRegister();
    assert.ok(!releasedRegister.batches.some(({ id }) => id === deleting.id));
    for (const row of [first, second]) {
      const original = findRow(beforeDelete, row);
      const released = findRow(releasedRegister, row);
      assert.deepEqual(released, {
        ...original,
        batchId: null,
        version: original.version + 1,
      });
    }
    assert.equal(findRow(releasedRegister, unrelated).batchId, protectedId);
    const outdatedReview = await requestBatch({
      ...comparePayload,
      duplicateOverride: {
        token: activeWarning.body.duplicateWarning.token,
        reason: "Stale review",
      },
    });
    assert.equal(outdatedReview.status, 409);
    assert.ok(
      outdatedReview.body.duplicateWarning.matches.every(
        (match) => match.status === "Deleted",
      ),
    );
    const reusePayload = payloadFor(
      "QA Reuse Released Manpower",
      [first, second].map((row) => findRow(releasedRegister, row)),
    );
    const historyWarning = await requestBatch(reusePayload);
    assert.equal(historyWarning.status, 409);
    assert.ok(historyWarning.body.duplicateWarning.canProceed);
    assert.ok(
      historyWarning.body.duplicateWarning.matches.some(
        (match) => match.status === "Deleted" && match.batchId === deleting.id,
      ),
    );
    const override = {
      token: historyWarning.body.duplicateWarning.token,
      reason: "Corrected selection after deletion",
    };
    assert.equal(
      (
        await requestBatch({
          ...reusePayload,
          duplicateOverride: { ...override, reason: "" },
        })
      ).status,
      400,
    );
    const reused = await requestBatch({
      ...reusePayload,
      duplicateOverride: override,
    });
    assert.equal(reused.status, 201);
    const audit = (await getBatch(reused.body.id)).workflow.duplicateOverride;
    assert.equal(audit.userId, roles.hr);
    assert.equal(audit.name, "QA Hr");
    assert.equal(audit.reason, override.reason);
    assert.ok(Date.parse(audit.at));
    assert.deepEqual(
      audit.matches,
      historyWarning.body.duplicateWarning.matches,
    );
    assert.deepEqual(
      reused.body.records[0].details,
      findRow(beforeDelete, first).details,
    );
    assert.equal(reused.body.records[0].grandTotal, first.grandTotal);
    const approved = await decide(
      await decide(reused.body, "prepared", "hr"),
      "approved",
      "manager",
    );
    assert.equal((await closeBatch(approved, "deleted", "admin")).status, 409);
    assert.equal((await closeBatch(approved, "cancelled", "hr")).status, 403);
    assert.equal(
      (await closeBatch(approved, "cancelled", "admin")).status,
      400,
    );
    const financeChecks = {
      financeConfirmed: true,
      financeReference: "FIN-QA-001",
    };
    const cancelled = await closeBatch(
      approved,
      "cancelled",
      "admin",
      financeChecks,
    );
    assert.equal(cancelled.status, 200);
    assert.deepEqual(
      cancelled.body.workflow.approved,
      approved.workflow.approved,
    );
    assert.equal(
      cancelled.body.workflow.closure.financeReference,
      financeChecks.financeReference,
    );
    assert.equal((await closeBatch(batch, "reversed", "admin")).status, 400);
    const reversed = await closeBatch(
      batch,
      "reversed",
      "admin",
      financeChecks,
    );
    assert.equal(reversed.status, 200);
    assert.deepEqual(
      reversed.body.workflow.paymentConfirmed,
      batch.workflow.paymentConfirmed,
    );
    assert.equal(reversed.body.paymentDate, batch.paymentDate);
    assert.equal((await fetchPayslip(rows[0].id)).status, 409);
    const archived = await pool.query(
      "SELECT version FROM freelance_payroll_payslips WHERE payroll_id=$1",
      [rows[0].id],
    );
    assert.deepEqual(archived.rows, [{ version: 1 }]);
    const importedPerson = await addAuditPerson(
      "QA Imported Payment Contractor",
      "QA-IMPORT-PAID",
    );
    const importedRow = await addAuditRow(importedPerson, "QA-IMPORT-PAID");
    const importedBatch = await requestBatch(
      payloadFor("QA Independent Workbook Payment", [importedRow]),
    );
    assert.equal(importedBatch.status, 201);
    await pool.query(
      'UPDATE freelance_payroll SET details = jsonb_set(details, \'{workbookPayment}\', \'{"status":"DONE","paymentDate":"2026-12-17"}\'::jsonb) WHERE id = $1',
      [importedRow.id],
    );
    assert.equal((await closeBatch(importedBatch.body, "deleted")).status, 409);
    assert.equal(
      (await getRegister()).batches.find(
        ({ id }) => id === importedBatch.body.id,
      ).closureAction,
      "reversed",
    );
    assert.equal(
      (await closeBatch(importedBatch.body, "reversed", "admin", financeChecks))
        .status,
      200,
    );
    assert.equal(
      getPayrollStatus(findRow(await getRegister(), importedRow)),
      "DONE",
    );
    const originalRecoveryBatch = await getBatch(partialSource.id);
    assert.equal(
      (await closeBatch(originalRecoveryBatch, "deleted")).status,
      200,
    );
    const afterSourceClosure = await getRegister();
    assert.equal(
      findRow(afterSourceClosure, chosen[0]).batchId,
      partialResult.body.id,
    );
    assert.ok(findRow(afterSourceClosure, untouched).batchId);
    const racePerson = await addAuditPerson(
      "QA Concurrent Contractor",
      "QA-RACE-993",
    );
    const concurrentRows = await Promise.all([
      addAuditRow(racePerson, "QA-CONCURRENT-FIRST"),
      addAuditRow(racePerson, "QA-CONCURRENT-SECOND"),
    ]);
    const decisions = await Promise.all(
      concurrentRows.map((row) =>
        requestBatch(payloadFor(row.details.reference, [row])),
      ),
    );
    assert.deepEqual(
      decisions.map(({ status }) => status),
      [201, 201],
    );
    console.log(
      "PASS: audited deletion and release, transactional rollback, allocation isolation, active and historical duplicate warnings, preserved register details, stale warning handling, override audit and finance safeguards.",
    );
  }
  // Restore registered signature for the dedicated browser test's fresh batch.
  await call(sigPath, "PATCH", { image: png }, "admin", true);
  if (process.env.PAYROLL_WORKFLOW_BROWSER === "1") {
    const deletionFixturePerson = await addAuditPerson(
      "QA Browser Delete Contractor",
      "QA-BROWSER-DELETE",
    );
    const deletionFixtureRow = await addAuditRow(
      deletionFixturePerson,
      "QA-BROWSER-DELETE",
    );
    const deletionFixtureBatch = await requestBatch(
      payloadFor("QA Browser Delete Batch", [deletionFixtureRow]),
    );
    assert.equal(deletionFixtureBatch.status, 201);
    const {
      manpowerId: _personId,
      categoryId: _categoryId,
      payPeriodStart: _payPeriodStart,
      payPeriodEnd: _payPeriodEnd,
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
      await createBatch({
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
      await createBatch({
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
          PAYROLL_QA_DELETE_BATCH: String(deletionFixtureBatch.body.id),
          PAYROLL_QA_DELETE_ROW: String(deletionFixtureRow.id),
          PAYROLL_QA_GROUP_CATEGORY: String(scope.categoryId),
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
