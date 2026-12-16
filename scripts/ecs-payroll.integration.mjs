/** Runs the shipped API and ECS migration against an owned, disposable database. */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createPayrollTestDatabase } from "./payroll-test-database.mjs";
import { addDays, malaysiaToday } from "../lib/db/src/calendar.ts";

const test = await createPayrollTestDatabase();
const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const pool = new (require("pg").Pool)({ connectionString: test.url });
const env = { ...process.env, APP_DATABASE_URL: test.url };
const api = "/api/hr-administration/external/payroll-process-tracking";
let server;
try {
  execFileSync("pnpm", ["--filter", "@workspace/db", "push-force"], {
    env,
    stdio: "pipe",
  });
  // Restore the original assignment schema in this empty disposable database.
  await pool.query("DROP TABLE ecs_payroll_assignments");
  await pool.query(
    await readFile("lib/db/migrations/20261202_ecs_payroll.sql", "utf8"),
  );
  await pool.query(`
    INSERT INTO ecs_payroll_contracts (number, name, project_code, defaults)
      VALUES ('ZZ-EXISTING', 'Existing contract', 'PR-LEGACY',
        '{"runTypes":["Basic Salary","Overtime (OT)"],"requiredDocs":[],"reviewerId":null,"approverId":null}');
  `);
  const assignmentMigration = await readFile(
    "lib/db/migrations/20261203_ecs_assignment_revisions.sql",
    "utf8",
  );
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["artifacts/api-server/dist/index.mjs"], {
    env: { ...env, PORT: String(port) },
    stdio: "inherit",
  });

  const staff = [
    ["Operator", true, ["hr-administration"], []],
    ["Reviewer", false, ["hr-administration"], []],
    ["Approver", false, ["hr-administration"], []],
    ["General", false, ["hr-administration"], []],
    ["View only", true, ["hr-administration"], ["hr-administration"]],
    ["Other module", false, ["hrms"], []],
    ["System admin", false, [], []],
  ];
  const cookies = [""];
  for (const [name, payrollHr, access, viewOnly] of staff) {
    const {
      rows: [{ id }],
    } = await pool.query(
      `INSERT INTO users(first_name,last_name,company_type,email,phone,password_hash,status,is_payroll_hr,module_access,module_view_only)
       VALUES ($1,'ECS','lenog',$2,'','invalid','approved',$3,$4,$5) RETURNING id`,
      [name, `ecs-${cookies.length}@example.test`, payrollHr, access, viewOnly],
    );
    if (name === "System admin")
      await pool.query("UPDATE users SET role='super_admin' WHERE id=$1", [id]);
    const token = randomBytes(32).toString("hex");
    await pool.query(
      "INSERT INTO sessions(token,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')",
      [token, id],
    );
    cookies[id] = `session=${token}`;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      if ((await fetch(origin + "/api/healthz")).ok) break;
    } catch {}
    if (attempt === 60 || server.exitCode !== null)
      throw new Error("The QA API failed to start.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  async function call(
    path,
    { user = 1, method = "GET", body, status = 200, fullPath = false } = {},
  ) {
    const response = await fetch(origin + (fullPath ? "" : api) + path, {
      method,
      headers: {
        Cookie: cookies[user],
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = response.status === 204 ? undefined : await response.json();
    assert.equal(
      response.status,
      status,
      `${method} ${path} for user ${user}: ${JSON.stringify(data)}`,
    );
    return data;
  }
  const put = (path, body, status = 204, user = 1) =>
    call(path, { method: "PUT", body, status, user });
  const post = (path, body, status = 200, user = 1) =>
    call(path, { method: "POST", body, status, user });
  const removeContract = (number, version, status = 204, user = 1) =>
    call(`/contracts/${encodeURIComponent(number)}`, {
      method: "DELETE",
      body: { version },
      status,
      user,
    });

  const legacyCreate = {
    contractNumber: "ZZ-EXISTING",
    period: "2025-11",
    config: {
      cutoffStart: "2025-11-01",
      cutoffEnd: "2025-11-30",
      deadline: "2025-12-02",
      runTypes: ["Basic Salary", "Overtime (OT)"],
      schedule: { "Basic Salary": "2025-12-05", "Overtime (OT)": "2025-12-09" },
      requiredDocs: [],
      reviewerId: 2,
      approverId: 3,
    },
  };
  const migrationError = await post("/cycles", legacyCreate, 503);
  assert.match(migrationError.error, /20261203_ecs_assignment_revisions\.sql/);
  assert.deepEqual((await call("/dashboard")).cycles, []);
  await pool.query(assignmentMigration);
  await pool.query(assignmentMigration);
  assert.deepEqual(await call("/manpower"), []);
  const firstStaff = {
    profile: {
      staffId: "ZZ-ABSENT",
      fullName: "Absent from workbook",
      contractNumber: "ZZ-MANUAL",
    },
    effectiveFrom: "2025-01-01",
    version: null,
  };
  await put("/manpower/ZZ-ABSENT", firstStaff, 403, 4);
  if (process.argv.includes("--browser")) {
    const { testEcsPayrollInBrowser } =
      await import("./ecs-payroll.browser.mjs");
    await testEcsPayrollInBrowser(origin, cookies[1], { manualOnly: true });
  } else {
    await put("/manpower/ZZ-ABSENT", firstStaff);
  }
  const [manuallyAdded] = await call("/manpower");
  const assignedContract = (await call("/dashboard")).contracts.find(
    ({ number }) => number === "ZZ-MANUAL",
  );
  assert.match(
    (
      await removeContract(assignedContract.number, assignedContract.version, 409)
    ).error,
    /manpower assignment history/,
  );
  assert.equal(manuallyAdded.profile.fullName, firstStaff.profile.fullName);
  assert.equal(
    manuallyAdded.profile.contractNumber,
    firstStaff.profile.contractNumber,
  );
  assert.equal(manuallyAdded.effectiveFrom, firstStaff.effectiveFrom);
  const manualContract = (await call("/dashboard")).contracts.find(
    ({ number }) => number === firstStaff.profile.contractNumber,
  );
  assert.equal(manualContract.name, firstStaff.profile.contractNumber);
  await put("/manpower/ZZ-ABSENT", firstStaff, 409);
  assert.ok(
    (await call("/audit")).entries.some(
      ({ action, subject }) =>
        action === "add manpower" && subject === "ZZ-ABSENT",
    ),
  );
  const absentAssignment = await pool.query(
    "SELECT * FROM ecs_payroll_assignments WHERE staff_id='ZZ-ABSENT'",
  );
  assert.equal(absentAssignment.rows[0].revision, 1);
  assert.equal(absentAssignment.rows[0].superseded, false);
  console.log(
    "PASS: Manual manpower creation from an empty Master List, assignment persistence, and duplicate protection.",
  );

  await call("/access", { user: 0, status: 401 });
  await call("/access", { user: 6, status: 403 });
  await call("/manpower", { user: 4, status: 403 });
  assert.equal((await call("/access")).operator, true);
  const payload = {
    effectiveFrom: "2025-01-01",
    rows: [
      {
        row: 2,
        values: {
          staffId: "0001",
          fullName: "Alex Case",
          contractNumber: " ctr-1 ",
        },
      },
      {
        row: 3,
        values: {
          staffId: "DUP",
          fullName: "Duplicate A",
          contractNumber: "ANOTHER-CONTRACT",
        },
      },
      {
        row: 4,
        values: {
          staffId: " dup ",
          fullName: "Duplicate B",
          contractNumber: "CTR-1",
        },
      },
      { row: 5, values: { staffId: "INVALID", contractNumber: "CTR-1" } },
      {
        row: 6,
        values: { staffId: "NO-CONTRACT", fullName: "Missing Contract" },
      },
    ],
  };
  await post("/import/preview", payload, 403, 5);
  const absent = await call("/manpower");
  assert.equal(absent[0].profile.projectCode, "");
  const preview = await post("/import/preview", payload);
  assert.deepEqual(preview.counts, {
    new: 1,
    updated: 0,
    unchanged: 0,
    duplicate: 2,
    invalid: 2,
  });
  assert.equal(preview.rows[0].contractNumber, "CTR-1");
  assert.equal(Object.hasOwn(preview.rows[0], "projectCode"), false);
  assert.equal(preview.rows.at(-1).detail, "Missing Contract Number");
  assert.deepEqual(await call("/manpower"), absent);
  await post("/import/confirm", { ...payload, token: randomUUID() }, 409);
  await post("/import/confirm", { ...payload, token: preview.token }, 409, 7);
  await post("/import/confirm", { ...payload, token: preview.token });
  await post("/import/confirm", { ...payload, token: preview.token }, 409);
  const initialMaster = await call("/manpower");
  const [person] = initialMaster;
  assert.equal(person.profile.staffId, "0001");
  assert.equal(person.profile.projectCode, "");
  const repeated = await post("/import/preview", payload);
  assert.deepEqual(repeated.counts, {
    new: 0,
    updated: 0,
    unchanged: 1,
    duplicate: 2,
    invalid: 2,
  });
  await post("/import/confirm", { ...payload, token: repeated.token });
  assert.deepEqual(await call("/manpower"), initialMaster);
  assert.deepEqual((await call("/audit")).entries[0].newValue, repeated.counts);
  await put("/manpower/0001", {
    profile: {
      ...person.profile,
      position: "Technician",
    },
    version: 1,
    effectiveFrom: "2025-02-01",
  });
  await put(
    "/manpower/0001",
    { profile: person.profile, version: 1, effectiveFrom: "2025-02-01" },
    409,
  );
  assert.equal((await call("/manpower"))[0].profile.position, "Technician");
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM ecs_payroll_assignments WHERE staff_id='0001'",
      )
    ).rows[0].count,
    2,
  );
  assert.deepEqual(
    (await call("/api/hr-administration/external", { fullPath: true }))
      .manpower,
    [],
  );
  console.log(
    "PASS: Phase 1 master preview, duplicate handling, manual amendment, database persistence, permissions, and existing external manpower route",
  );
  const config = {
    cutoffStart: "2025-01-01",
    cutoffEnd: "2025-01-31",
    deadline: "2025-02-05",
    runTypes: ["Basic Salary", "Overtime (OT)"],
    schedule: { "Basic Salary": "2025-02-07", "Overtime (OT)": "2025-02-10" },
    requiredDocs: ["Payroll summary"],
    reviewerId: 2,
    approverId: 3,
  };
  const contract = (await call("/dashboard")).contracts[0];
  const registeredContract = await put(
    "/contracts",
    {
      contract: {
        ...contract,
        name: "Operations Contract",
        projectCode: "PR-1",
      },
      version: contract.version,
    },
    200,
  );
  const create = { contractNumber: "CTR-1", period: "2025-01", config };
  const cycle = await post("/cycles", create, 201);
  assert.match(
    (
      await removeContract(
        registeredContract.number,
        registeredContract.version,
        409,
      )
    ).error,
    /has payroll cycles/,
  );
  await post("/cycles", create, 409);
  assert.equal(cycle.state.roster[0].position, "");
  assert.equal(cycle.contractName, "Operations Contract");
  const detail = await call(`/cycles/${cycle.id}`, { user: 2 });
  assert.equal(detail.cycle.id, cycle.id);
  await call(`/cycles/${cycle.id}`, { user: 4, status: 403 });
  const overview = await call(
    "/dashboard?year=2025&month=01&contract=CTR-1&project=PR-1&status=Attention%20Required",
    { user: 4 },
  );
  assert.equal(overview.summary.active, 1);
  assert.equal(overview.summary.attention, 1);
  assert.equal(overview.cycles[0].timesheets.pending, 0);
  assert.equal(overview.cycles[0].timesheets.overdue, 1);
  assert.equal(overview.cycles[0].tasks[0].section, "pre");
  assert.equal(overview.cycles[0].state, undefined);
  assert.equal((await call("/dashboard?status=Closed")).cycles.length, 0);
  console.log(
    "PASS: Phase 2 cycle uniqueness, historical roster, filters, aggregates, and workspace access",
  );

  const cyclePath = `/cycles/${cycle.id}`;
  let current = cycle;
  async function act(
    command,
    { attachment, status = 200, user = 1, version = current.version } = {},
  ) {
    const result = await post(
      `${cyclePath}/actions`,
      { version, command, attachment },
      status,
      user,
    );
    if (status === 200) current = result;
    return result;
  }
  const mark = (key, done = true, options) =>
    act(
      {
        action: "check",
        key,
        value: { done, documentId: null, remarks: "" },
      },
      options,
    );
  const receipt = {
    received: true,
    receivedDate: "2025-02-04",
    documentId: null,
    remarks: "",
  };
  const attachment = {
    name: "timesheet.pdf",
    base64: Buffer.from("QA timesheet").toString("base64"),
  };
  const basic = "Basic Salary";
  const ot = "Overtime (OT)";
  const markRun = (type, key, done = true, options) =>
    act(
      {
        action: "check",
        type,
        key,
        value: { done, documentId: null, remarks: "" },
      },
      options,
    );
  const decision = (type, action, reason, options) =>
    act({ type, action, reason }, options);
  assert.match(
    (await call("/notifications")).reminders[0].message,
    /timesheet overdue/,
  );
  assert.deepEqual((await call("/notifications", { user: 2 })).reminders, []);
  await markRun(basic, "attendance", true, { status: 409 });
  await mark("preReview", true, { status: 409 });
  await act(
    {
      action: "timesheet",
      staffId: "0001",
      value: { ...receipt, receivedDate: null },
    },
    { attachment, status: 400 },
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM ecs_payroll_documents",
      )
    ).rows[0].count,
    0,
  );
  const timesheet = (value) => ({
    action: "timesheet",
    staffId: "0001",
    value,
  });
  await act({
    action: "configure",
    config: { ...config, deadline: malaysiaToday() },
  });
  assert.deepEqual((await call(cyclePath)).summary.timesheets, {
    total: 1,
    received: 0,
    pending: 0,
    overdue: 0,
    awaiting: 1,
    submissionRate: 0,
  });
  const pending = {
    received: false,
    inProgress: true,
    receivedDate: null,
    documentId: null,
    remarks: "",
  };
  await act(timesheet(pending), { user: 2, status: 403 });
  await act(timesheet(pending), { attachment, status: 400 });
  await act(timesheet(pending));
  assert.deepEqual(
    (await call(cyclePath)).cycle.state.timesheets["0001"],
    pending,
  );
  pending.remarks = "Awaiting supervisor verification.";
  await act(timesheet(pending));
  const pendingDetails = await call(cyclePath);
  assert.deepEqual(pendingDetails.cycle.state.timesheets["0001"], pending);
  assert.deepEqual(pendingDetails.summary.timesheets, {
    total: 1,
    received: 0,
    pending: 1,
    overdue: 0,
    awaiting: 0,
    submissionRate: 0,
  });
  assert.match(
    (await call("/notifications")).reminders[0].message,
    /timesheet due today/,
  );
  await act({ action: "configure", config });
  const overdueDetails = await call(cyclePath);
  assert.deepEqual(overdueDetails.cycle.state.timesheets["0001"], pending);
  assert.equal(overdueDetails.summary.timesheets.pending, 0);
  assert.equal(overdueDetails.summary.timesheets.overdue, 1);
  await act(timesheet({ ...receipt, remarks: pending.remarks }), { attachment });
  const receivedWithRemarks =
    (await call(cyclePath)).cycle.state.timesheets["0001"];
  assert.equal(receivedWithRemarks.received, true);
  assert.equal(receivedWithRemarks.inProgress, undefined);
  assert.equal(receivedWithRemarks.receivedDate, receipt.receivedDate);
  assert.ok(receivedWithRemarks.documentId);
  await act(timesheet({ ...pending, remarks: receivedWithRemarks.remarks }));
  assert.deepEqual(
    (await call(cyclePath)).cycle.state.timesheets["0001"],
    pending,
  );
  await act(timesheet({ ...receipt, receivedDate: null }), { status: 400 });
  await act(timesheet(receipt));
  assert.deepEqual(
    (await call(cyclePath)).cycle.state.timesheets["0001"],
    receipt,
  );
  assert.equal((await call("/dashboard")).cycles[0].timesheets.received, 1);
  const withoutAttachment = (await call("/dashboard")).cycles[0];
  assert.equal(withoutAttachment.timesheets.submissionRate, 100);
  assert.equal(withoutAttachment.timesheets.pending, 0);
  assert.equal(withoutAttachment.timesheets.overdue, 0);
  assert.equal(Object.hasOwn(withoutAttachment.timesheets, "verified"), false);
  assert.ok(
    !(await call("/notifications")).reminders.some(({ message }) =>
      message.includes("timesheet"),
    ),
  );
  assert.ok(
    !withoutAttachment.tasks.some(({ label }) => label.includes("timesheet")),
  );
  await act(
    { action: "timesheet", staffId: "0001", value: receipt },
    { attachment },
  );
  const documentId = current.state.timesheets["0001"].documentId;
  const download = (user) =>
    fetch(`${origin}${api}${cyclePath}/documents/${documentId}`, {
      headers: { Cookie: cookies[user] },
    });
  assert.equal(await (await download(1)).text(), "QA timesheet");
  assert.equal((await download(4)).status, 403);
  await act({
    action: "input",
    value: { type: "Unpaid Leave", remarks: "QA adjustment", documentId: null },
  });
  await mark("roster");
  await mark("inputs", true, { user: 2, status: 403 });
  await mark("inputs", true, { version: 1, status: 409 });
  await mark("inputs");
  await mark("preReview");
  assert.equal((await call("/dashboard")).cycles[0].pre.label, "Ready");
  assert.equal((await call("/dashboard")).cycles[0].processing.done, 0);
  const ready = (await call("/dashboard")).cycles[0];
  assert.equal(ready.pre.label, "Ready");
  assert.equal(ready.timesheets.submissionRate, 100);
  await mark("inputs", false);
  assert.equal(current.state.checks.preReview.done, false);
  await mark("inputs");
  await mark("preReview");
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM ecs_payroll_audit WHERE action = 'check' AND subject = 'inputs'",
      )
    ).rows[0].count,
    3,
  );
  console.log(
    "PASS: Phase 3 receipt-based progress, optional timesheet attachments, private downloads, checklist gates and amendment audit",
  );

  await decision(basic, "submit", "", { status: 409 });
  const discrepancy = {
    description: "Attendance discrepancy",
    resolution: "",
    documentId: null,
  };
  await act({ action: "discrepancy", type: basic, value: discrepancy });
  const held = (await call("/dashboard")).cycles[0];
  assert.equal(held.status, "Attention Required");
  assert.equal(held.runWorkflows[basic], "On Hold");
  await act({ action: "noManpowerInputs", confirmed: true }, { status: 409 });
  await markRun(basic, "attendance", true, { status: 400 });
  await markRun(ot, "unpaidLeave", true, { status: 400 });
  await markRun(ot, "attendance");
  const [discrepancyId] = Object.keys(
    current.state.processingRuns[basic].discrepancies,
  );
  await act({
    action: "discrepancy",
    type: basic,
    id: discrepancyId,
    value: { ...discrepancy, resolution: "Checked with site supervisor" },
  });
  const calculate = (type, earnings, deductions, options = {}) =>
    act(
      {
        action: "calculation",
        type,
        value: {
          earnings,
          deductions,
          reference: `QA-${type}`,
          documentId: null,
        },
      },
      {
        attachment: { ...attachment, name: "calculated-payroll.pdf" },
        ...options,
      },
    );
  await markRun(basic, "calculations");
  const calculationRun = (await call(cyclePath)).cycle.state.processingRuns[
    basic
  ];
  assert.equal(calculationRun.checks.calculations.done, true);
  assert.equal(calculationRun.checks.calculations.documentId, null);
  assert.equal(calculationRun.calculation, undefined);
  const confirmation = (await call(`/audit?cycle=${cycle.id}`)).entries.find(
    ({ action, subject }) =>
      action === "check" && subject === `${basic} · calculations`,
  );
  assert.equal(confirmation.actorId, 1);
  assert.ok(Number.isFinite(Date.parse(confirmation.at)));
  assert.equal(confirmation.newValue.value.done, true);
  const leave = {
    action: "manpowerInput",
    value: { category: "Unpaid Leave", staffId: "0001", remarks: "QA leave" },
  };
  await act(
    { ...leave, value: { ...leave.value, staffId: "NOT-ON-ROSTER" } },
    { status: 400 },
  );
  await act(leave);
  const [leaveId] = Object.keys(
    current.state.processingRuns[basic].payrollInputs.entries,
  );
  await act(leave, { status: 409 });
  await act({ action: "noManpowerInputs", confirmed: true }, { status: 409 });
  await act({
    ...leave,
    id: leaveId,
    value: { ...leave.value, remarks: "Amended leave" },
  });
  const advance = {
    ...leave,
    value: { ...leave.value, category: "Advance Salary Deduction" },
  };
  await act(advance);
  assert.equal(
    Object.keys(
      (await call(cyclePath)).cycle.state.processingRuns[basic].payrollInputs
        .entries,
    ).length,
    2,
  );
  await act({ action: "removeManpowerInput", id: leaveId });
  const [advanceId] = Object.keys(
    current.state.processingRuns[basic].payrollInputs.entries,
  );
  await act({ action: "removeManpowerInput", id: advanceId });
  assert.equal((await call("/dashboard")).cycles[0].processing.done, 2);
  await act({ action: "noManpowerInputs", confirmed: true });
  assert.equal(
    (await call(cyclePath)).cycle.state.processingRuns[basic].payrollInputs
      .noInputRequired,
    true,
  );
  await act(leave);
  assert.equal(
    current.state.processingRuns[basic].payrollInputs.noInputRequired,
    false,
  );
  await decision(basic, "submit", "", { status: 409 });
  const preparedBasics = (await call("/dashboard")).cycles[0].processing;
  assert.equal(preparedBasics.done, 3);
  assert.equal(preparedBasics.total, 10);
  await markRun(basic, "summaryReview", true, { user: 2, status: 403 });
  // The summary ticks follow ECS Payroll Review & Approval (SOP).
  await markRun(basic, "summaryReview", true, { status: 409 });
  const sopFor = (phase, status) =>
    pool.query(
      `INSERT INTO ecs_sop_submissions(reference,period,phase,contract_code,contract_name,status,initiator_id)
       VALUES ($1,'2025-01',$2,'CTR-1','CTR-1 test',$3,1)`,
      [`T-${phase}`, phase, status],
    );
  await sopFor("basic", "pending_approval");
  await markRun(basic, "summaryReview");
  const reviewedVersion = current.version;
  await markRun(basic, "summaryReview");
  assert.equal(current.version, reviewedVersion);
  assert.equal(current.state.processingRuns[basic].workflow, "Draft");
  assert.equal(
    current.state.processingRuns[basic].checks.summaryApproval,
    undefined,
  );
  await markRun(basic, "summaryApproval", true, { status: 409 });
  await pool.query(
    "UPDATE ecs_sop_submissions SET status='approved' WHERE reference='T-basic'",
  );
  await markRun(basic, "summaryApproval");
  assert.equal(current.state.processingRuns[basic].workflow, "Approved");
  assert.equal(
    current.state.processingRuns[basic].approvedVersion,
    current.version,
  );
  assert.equal(current.state.processingRuns[ot].workflow, "Draft");
  assert.equal(current.approvedVersion, null);
  await act({ action: "close" }, { status: 409 });
  await act({ action: "noManpowerInputs", confirmed: true }, { status: 409 });
  await act({ action: "configure", config }, { status: 409 });
  const earlyPayment = {
    action: "payment",
    type: basic,
    value: {
      scheduledDate: "2025-02-07",
      paidDate: "2025-02-07",
    },
  };
  await act({ ...earlyPayment, type: ot }, { attachment, status: 409 });
  await act(earlyPayment, { attachment });
  assert.equal((await call("/dashboard")).cycles[0].payments[basic], "Paid");
  await markRun(ot, "ot");
  await calculate(ot, 50000, 5000);
  assert.deepEqual((await call("/dashboard")).summary.costing, {
    earnings: 50000,
    deductions: 5000,
  });
  await sopFor("ot", "approved");
  await markRun(ot, "summaryApproval");
  await markRun(ot, "summaryReview");
  await markRun(ot, "attendanceReport");
  assert.equal(current.state.processingRuns[ot].workflow, "Draft");
  await markRun(ot, "calculations");
  assert.equal(current.state.processingRuns[ot].workflow, "Approved");
  assert.equal(current.state.workflow, "Approved");
  assert.equal(current.approvedVersion, current.version);
  assert.equal((await call("/dashboard")).cycles[0].processing.percent, 100);
  assert.deepEqual(
    (await call(cyclePath, { user: 2 })).cycle.state.payments,
    {},
  );
  const confirmationAudit = (await call(`/audit?cycle=${cycle.id}`)).entries;
  for (const operation of [basic, ot]) {
    for (const key of ["calculations", "summaryReview", "summaryApproval"]) {
      const entries = confirmationAudit.filter(
        ({ action, subject }) =>
          action === "check" && subject === `${operation} · ${key}`,
      );
      assert.equal(entries.length, 1);
      assert.equal(entries[0].actorId, 1);
      assert.ok(Number.isFinite(Date.parse(entries[0].at)));
      assert.equal(entries[0].newValue.value.done, true);
    }
  }
  assert.ok(
    (await call("/notifications")).reminders.some(
      ({ message }) => message === "Overtime (OT) payment confirmation overdue",
    ),
  );
  console.log(
    "PASS: Phase 4 manual run confirmations, independent approvals, audit and payment gates",
  );

  await act({ action: "close" }, { status: 409 });
  const basePayment = { scheduledDate: "2025-02-08", paidDate: "2025-02-07" };
  await act(
    {
      action: "payment",
      type: basic,
      value: { ...basePayment, paidDate: "2099-01-01" },
    },
    { status: 400 },
  );
  await act(
    { action: "payment", type: basic, value: basePayment },
    { user: 2, status: 403 },
  );
  await act({ action: "payment", type: basic, value: basePayment });
  await act({
    action: "payment",
    type: ot,
    value: { scheduledDate: "2025-02-12", paidDate: null },
  });
  const paymentDetails = (await call(cyclePath)).cycle;
  assert.equal(paymentDetails.config.schedule[basic], "2025-02-08");
  assert.equal(paymentDetails.config.schedule[ot], "2025-02-12");
  assert.equal(paymentDetails.state.payments[basic].paidDate, "2025-02-07");
  assert.equal(paymentDetails.state.payments[ot].paidDate, null);
  const paymentAudit = (await call(`/audit?cycle=${cycle.id}`)).entries.find(
    ({ action, subject }) => action === "payment" && subject === ot,
  );
  assert.equal(paymentAudit.actorId, 1);
  assert.ok(Number.isFinite(Date.parse(paymentAudit.at)));
  const paymentView = (await call("/dashboard")).cycles[0];
  assert.equal(paymentView.payments[basic], "Paid");
  assert.equal(paymentView.payments[ot], "Not Paid");
  assert.equal(paymentView.status, "Attention Required");
  await act({
    action: "payment",
    type: ot,
    value: { scheduledDate: "2025-02-12", paidDate: "2025-02-13" },
  });
  assert.equal((await call("/dashboard")).cycles[0].payments[ot], "Paid");
  await act({
    action: "payment",
    type: ot,
    value: { scheduledDate: "2025-02-12", paidDate: null },
  });
  await act(
    { action: "exception", key: "payments", reason: "Documented reschedule" },
    { status: 403 },
  );
  await act(
    { action: "exception", key: "payments", reason: "Documented reschedule" },
    { user: 7 },
  );
  const payslip = (status, issuedDate = null, documentId = null) => ({
    action: "payslip",
    staffId: "0001",
    value: { status, issuedDate, documentId },
  });
  const payslipChecklist = (generated, ...staffIds) => ({
    action: "payslipChecklist",
    entries: staffIds.map((staffId) => ({ staffId, generated })),
  });
  await act(payslip("Issued", "2025-02-07"), { status: 409 });
  await act(payslipChecklist(true, "0001"));
  assert.deepEqual(current.state.payslips["0001"], {
    status: "Generated",
    issuedDate: null,
    documentId: null,
  });
  await act(payslip("Generated"), {
    attachment: { ...attachment, name: "qa-payslip.pdf" },
  });
  const payslipDoc = current.state.payslips["0001"].documentId;
  await act(payslip("Reviewed", null, payslipDoc));
  await act(payslip("Issued", "2025-02-07", payslipDoc));
  await act(payslipChecklist(false, "0001"));
  assert.deepEqual(current.state.payslips["0001"], {
    status: "Issued",
    issuedDate: "2025-02-07",
    documentId: payslipDoc,
    generated: false,
  });
  assert.equal((await call(cyclePath)).summary.payslips.generated, 0);
  await act(payslipChecklist(true, "0001"));
  assert.ok(
    (await call(cyclePath)).documents.some(({ id }) => id === payslipDoc),
  );
  const reviewerView = await call(cyclePath, { user: 2 });
  assert.deepEqual(reviewerView.cycle.state.payslips, {});
  assert.ok(!reviewerView.documents.some(({ id }) => id === payslipDoc));
  const privateDownload = await fetch(
    `${origin}${api}${cyclePath}/documents/${payslipDoc}`,
    { headers: { Cookie: cookies[2] } },
  );
  assert.equal(privateDownload.status, 404);
  const issue = {
    type: "Payroll Queries",
    description: "QA payroll query",
    assignedId: 1,
    action: "",
    status: "Open",
    resolvedDate: null,
    documentId: null,
  };
  await act({ action: "issue", value: issue });
  await mark("reconciliation", true, { status: 409 });
  const issueId = Object.keys(current.state.issues)[0];
  await act({
    action: "issue",
    id: issueId,
    value: {
      ...issue,
      action: "Verified with HR",
      status: "Resolved",
      resolvedDate: "2025-02-10",
    },
  });
  await mark("reconciliation");
  const approvedVersion = current.approvedVersion;
  await act({
    action: "close",
    reason: "QA closure after authorised exception",
  });
  assert.equal(current.state.workflow, "Closed");
  assert.equal(current.approvedVersion, approvedVersion);
  await act(payslip("Reviewed", null, payslipDoc), { status: 409 });
  await act(payslipChecklist(false, "0001"), { status: 409 });
  assert.equal((await call("/dashboard?status=Closed")).summary.completed, 1);
  const closed = current;
  const closedWorkspace = await call(cyclePath);
  const transfer = {
    effectiveFrom: "2025-03-01",
    rows: [
      {
        row: 2,
        values: {
          staffId: "0001",
          fullName: "Alex Amended",
          contractNumber: "CTR-2",
          projectCode: "PR-2",
        },
      },
    ],
  };
  const transferPreview = await post("/import/preview", transfer);
  assert.equal(transferPreview.counts.updated, 1);
  await post("/import/confirm", { ...transfer, token: transferPreview.token });
  assert.deepEqual(await call(cyclePath), closedWorkspace);
  const [transferred] = await call("/manpower");
  assert.equal(transferred.profile.position, "Technician");
  assert.equal(transferred.profile.projectCode, "");
  const { contracts } = await call("/dashboard");
  assert.deepEqual(
    contracts.find(({ number }) => number === "CTR-1"),
    registeredContract,
  );
  assert.equal(
    contracts.find(({ number }) => number === "CTR-2").projectCode,
    "",
  );
  const transferredCycle = await post(
    "/cycles",
    {
      contractNumber: "CTR-2",
      period: "2025-03",
      config: { ...config, cutoffStart: "2025-03-01", cutoffEnd: "2025-03-31" },
    },
    201,
  );
  assert.deepEqual(
    transferredCycle.state.roster.map(({ staffId }) => staffId),
    ["0001"],
  );
  const sameDay = {
    ...transfer,
    rows: [
      {
        row: 2,
        values: { ...transfer.rows[0].values, contractNumber: "CTR-3" },
      },
      {
        row: 3,
        values: {
          staffId: "NEW-STAFF",
          fullName: "New Starter",
          contractNumber: "CTR-3",
        },
      },
    ],
  };
  const sameDayPreview = await post("/import/preview", sameDay);
  assert.equal(sameDayPreview.counts.updated, 1);
  assert.equal(sameDayPreview.counts.new, 1);
  assert.match(sameDayPreview.rows[0].detail, /previously CTR-2/);
  await post("/import/confirm", { ...sameDay, token: sameDayPreview.token });
  const correctedCycle = await post(
    "/cycles",
    {
      contractNumber: "CTR-3",
      period: "2025-03",
      config: transferredCycle.config,
    },
    201,
  );
  assert.deepEqual(
    correctedCycle.state.roster.map(({ staffId }) => staffId),
    ["0001", "NEW-STAFF"],
  );
  const formerCycle = await post(
    "/cycles",
    {
      contractNumber: "CTR-2",
      period: "2025-04",
      config: { ...config, cutoffStart: "2025-04-01", cutoffEnd: "2025-04-30" },
    },
    201,
  );
  assert.deepEqual(formerCycle.state.roster, []);
  assert.deepEqual(
    (await call(`/cycles/${transferredCycle.id}`)).cycle,
    transferredCycle,
  );
  assert.deepEqual(await call(cyclePath), closedWorkspace);
  const assignmentHistory = await pool.query(`
    SELECT contract_number, superseded, effective_until::text
    FROM ecs_payroll_assignments WHERE staff_id='0001'
    ORDER BY effective_from, revision
  `);
  assert.deepEqual(assignmentHistory.rows, [
    {
      contract_number: "CTR-1",
      superseded: false,
      effective_until: "2025-02-01",
    },
    {
      contract_number: "CTR-1",
      superseded: false,
      effective_until: "2025-03-01",
    },
    { contract_number: "CTR-2", superseded: true, effective_until: null },
    { contract_number: "CTR-3", superseded: false, effective_until: null },
  ]);
  assert.deepEqual(
    (await call("/manpower")).filter(
      ({ profile }) => profile.staffId === "ZZ-ABSENT",
    ),
    absent,
  );
  const latestImport = (await call("/audit")).entries[0];
  assert.equal(latestImport.action, "confirm manpower import");
  assert.equal(latestImport.actorId, 1);
  assert.ok(Number.isFinite(Date.parse(latestImport.at)));
  assert.deepEqual(latestImport.newValue, sameDayPreview.counts);
  console.log(
    "PASS: Phase 5 payments and closure, same-date transfer history, absent staff, audit totals and unchanged payroll workspaces",
  );

  await call("/audit", { user: 2, status: 403 });
  const history = await call(`/audit?cycle=${cycle.id}`);
  const closure = history.entries.find(({ action }) => action === "close");
  assert.equal(closure.oldValue.status, "In Progress");
  assert.equal(closure.newValue.status, "Closed");
  assert.equal(closure.actorId, 1);
  assert.equal(
    history.entries[0].reason,
    "QA closure after authorised exception",
  );
  assert.ok(history.next);
  const older = await call(`/audit?cycle=${cycle.id}&before=${history.next}`);
  assert.ok(older.entries.every(({ id }) => id < history.next));
  await pool.query(
    "INSERT INTO ecs_payroll_notifications (cycle_id, recipient_id, message) VALUES ($1, 2, 'Earlier review notification')",
    [cycle.id],
  );
  const myInbox = await call("/notifications", { user: 2 });
  assert.equal(myInbox.unread, 1);
  assert.equal(myInbox.notifications.length, 1);
  assert.equal((await call("/notifications", { user: 4 })).unread, 0);
  const noticeId = myInbox.notifications[0].id;
  await put(`/notifications/${noticeId}/read`, undefined, 404, 4);
  await put(`/notifications/${noticeId}/read`, undefined, 204, 2);
  assert.equal((await call("/notifications", { user: 2 })).unread, 0);
  await put("/notifications/read", undefined, 204, 2);
  assert.equal((await call("/notifications", { user: 2 })).unread, 0);
  assert.equal((await call("/notifications")).unread, 0);
  const largeImport = {
    effectiveFrom: "2025-01-01",
    rows: Array.from({ length: 1005 }, (_, index) => ({
      row: index + 2,
      values: {
        staffId: `BULK-${index}`,
        fullName: `Bulk QA ${index}`,
        contractNumber: "BULK-CONTRACT",
      },
    })),
  };
  const largePreview = await post("/import/preview", largeImport);
  assert.equal(largePreview.counts.new, 1005);
  const importBody = { ...largeImport, token: largePreview.token };
  await pool.query(`
    ALTER TABLE ecs_payroll_manpower ADD CONSTRAINT qa_reject_final_chunk
    CHECK (staff_id <> 'BULK-1000')
  `);
  await post("/import/confirm", importBody, 500);
  const rolledBack = await pool.query(`
    SELECT (SELECT count(*)::int FROM ecs_payroll_manpower WHERE staff_id LIKE 'BULK-%') AS people,
      (SELECT count(*)::int FROM ecs_payroll_assignments WHERE contract_number='BULK-CONTRACT') AS assignments,
      (SELECT count(*)::int FROM ecs_payroll_contracts WHERE number='BULK-CONTRACT') AS contracts,
      (SELECT count(*)::int FROM ecs_payroll_audit WHERE subject LIKE 'BULK-%') AS audit
  `);
  assert.deepEqual(rolledBack.rows[0], {
    people: 0,
    assignments: 0,
    contracts: 0,
    audit: 0,
  });
  await pool.query(
    "ALTER TABLE ecs_payroll_manpower DROP CONSTRAINT qa_reject_final_chunk",
  );
  const confirmations = await Promise.all(
    Array.from({ length: 2 }, () =>
      fetch(origin + api + "/import/confirm", {
        method: "POST",
        headers: { Cookie: cookies[1], "Content-Type": "application/json" },
        body: JSON.stringify(importBody),
      }),
    ),
  );
  assert.deepEqual(
    confirmations.map(({ status }) => status).sort(),
    [200, 409],
  );
  const {
    rows: [bulkCount],
  } = await pool.query(
    "SELECT count(*)::int AS count FROM ecs_payroll_assignments WHERE contract_number='BULK-CONTRACT'",
  );
  assert.equal(bulkCount.count, 1005);
  console.log(
    "PASS: Phase 6 audit pagination and status history, private notification inbox, and read tracking",
  );

  const legacy = await post("/cycles", { ...create, period: "2025-02" }, 201);
  await pool.query(
    "UPDATE ecs_payroll_cycles SET state = jsonb_set(state - 'processingRuns', '{timesheets,0001}', $2::jsonb) WHERE id = $1",
    [legacy.id, JSON.stringify({ ...receipt, verified: false })],
  );
  const legacyPath = `/cycles/${legacy.id}`;
  const legacyRollup = (await call(legacyPath)).summary;
  assert.equal(legacyRollup.pre.done, 1);
  assert.equal(legacyRollup.timesheets.submissionRate, 100);
  await post(`${legacyPath}/actions`, {
    version: legacy.version,
    command: timesheet({ ...receipt, remarks: "Updated receipt note" }),
  });
  assert.deepEqual((await call(legacyPath)).cycle.state.timesheets["0001"], {
    ...receipt,
    verified: false,
    remarks: "Updated receipt note",
  });
  console.log(
    "PASS: Legacy receipt records retain their stored verification data and roll up by receipt.",
  );

  const historical = await post(
    "/cycles",
    { ...create, period: "2025-04" },
    201,
  );
  const historicalState = structuredClone(closed.state);
  delete historicalState.processingRuns[basic].payrollInputs;
  delete historicalState.processingRuns[basic].checks.advanceSalaryDeduction;
  delete historicalState.processingRuns[basic].checks.unpaidLeave;
  delete historicalState.processingRuns[basic].checks.calculations;
  historicalState.processingRuns[basic].calculation = {
    ...historicalState.processingRuns[ot].calculation,
    reference: "Legacy basic calculation",
  };
  delete historicalState.processingRuns[ot].checks.attendanceReport;
  delete historicalState.processingRuns[ot].checks.calculations;
  for (const type of [basic, ot]) {
    const historicalRun = historicalState.processingRuns[type];
    delete historicalRun.checks.summaryReview;
    delete historicalRun.checks.summaryApproval;
    historicalRun.reviewer = {
      userId: 2,
      at: "2025-02-07T01:00:00.000Z",
      reason: "Reviewed",
      outcome: "Forwarded",
    };
    historicalRun.approver = {
      userId: 3,
      at: "2025-02-07T02:00:00.000Z",
      reason: "Approved",
      outcome: "Approved",
    };
  }
  await pool.query(
    "UPDATE ecs_payroll_cycles SET state = $2, approved_version = $3 WHERE id = $1",
    [historical.id, historicalState, closed.approvedVersion],
  );
  const historicalDetails = await call(`/cycles/${historical.id}`);
  assert.equal(historicalDetails.summary.processing.percent, 100);
  assert.equal(historicalDetails.summary.processing.label, "Approved");
  assert.equal(historicalDetails.cycle.approvedVersion, closed.approvedVersion);
  assert.deepEqual(historicalDetails.cycle.state, historicalState);
  console.log(
    "PASS: Previously approved runs retain their original checklist data, totals and decisions.",
  );

  let disposableTracker = await post(
    "/cycles",
    { ...create, period: "2025-06" },
    201,
  );
  const disposablePath = `/cycles/${disposableTracker.id}`;
  async function changeDisposable(command, file) {
    disposableTracker = await post(`${disposablePath}/actions`, {
      version: disposableTracker.version,
      command,
      attachment: file,
    });
  }
  await changeDisposable(timesheet(receipt), attachment);
  for (const key of ["roster", "inputs", "preReview"])
    await changeDisposable({
      action: "check",
      key,
      value: { done: true, remarks: "", documentId: null },
    });
  await changeDisposable(leave);
  assert.equal(
    Object.keys(
      disposableTracker.state.processingRuns[basic].payrollInputs.entries,
    ).length,
    1,
  );
  await pool.query(
    "INSERT INTO ecs_payroll_notifications (cycle_id, recipient_id, message) VALUES ($1, 1, 'Draft fixture')",
    [disposableTracker.id],
  );
  const remove = (path, body, status = 204, user = 1) =>
    call(path, { method: "DELETE", body, status, user });
  const confirmed = {
    version: disposableTracker.version,
    confirmation: "CTR-1 2025-06",
  };
  const masterBeforeDeletion = await call("/manpower");
  await remove(disposablePath, { ...confirmed, confirmation: "CTR-1" }, 400);
  await remove(disposablePath, { ...confirmed, version: 1 }, 409);
  await remove(disposablePath, confirmed, 403, 4);
  await remove(disposablePath, confirmed);
  await call(disposablePath, { status: 404 });
  const leftovers = await pool.query(
    `SELECT (SELECT count(*)::int FROM ecs_payroll_documents WHERE cycle_id=$1) AS documents,
            (SELECT count(*)::int FROM ecs_payroll_audit WHERE cycle_id=$1) AS audit,
            (SELECT count(*)::int FROM ecs_payroll_notifications WHERE cycle_id=$1) AS notifications`,
    [disposableTracker.id],
  );
  assert.deepEqual(leftovers.rows[0], {
    documents: 0,
    audit: 0,
    notifications: 0,
  });
  const historicalPath = `/cycles/${historical.id}`;
  const historicalConfirmation = {
    version: historicalDetails.cycle.version,
    confirmation: "CTR-1 2025-04",
  };
  await remove(historicalPath, historicalConfirmation, 403);
  await remove(historicalPath, historicalConfirmation, 204, 7);
  await call(historicalPath, { status: 404 });
  assert.deepEqual(await call("/manpower"), masterBeforeDeletion);
  assert.deepEqual((await call(cyclePath)).cycle, closed);
  assert.ok(
    !(await call("/dashboard")).cycles.some(
      ({ id }) => id === disposableTracker.id || id === historical.id,
    ),
  );
  console.log(
    "PASS: Tracker deletion confirmation, closed-tracker restriction, atomic cleanup and preservation of master records and other cycles.",
  );
  const migratedCycle = await post("/cycles", legacyCreate, 201);
  assert.equal(migratedCycle.contractNumber, legacyCreate.contractNumber);
  assert.equal(migratedCycle.projectCode, "PR-LEGACY");
  assert.equal(migratedCycle.period, legacyCreate.period);
  assert.deepEqual(migratedCycle.config, legacyCreate.config);
  assert.deepEqual(migratedCycle.state.roster, []);
  const manualCycle = await post(
    "/cycles",
    {
      ...legacyCreate,
      contractNumber: firstStaff.profile.contractNumber,
    },
    201,
  );
  assert.deepEqual(
    manualCycle.state.roster.map(({ staffId }) => staffId),
    ["ZZ-ABSENT"],
  );
  console.log(
    "PASS: Cycle creation reports missing assignment storage and succeeds with the same payload after migration.",
  );
  const datePath = "/manpower/effective-date";
  const lookup = async (ids) =>
    (await call("/manpower")).filter(({ profile }) =>
      ids.includes(profile.staffId),
    );
  const dateRecords = (people) =>
    people.map(({ profile, version }) => ({
      staffId: profile.staffId,
      version,
    }));
  const targets = ["0001", "NEW-STAFF"];
  const beforeCorrection = await lookup(targets);
  const correction = {
    effectiveFrom: "2025-02-15",
    records: dateRecords(beforeCorrection.slice(0, 1)),
  };
  await post(datePath, correction, 403, 4);
  assert.deepEqual(await post(datePath, correction), { updated: 1 });
  await post(datePath, correction, 409);
  const afterCorrection = await lookup(targets);
  assert.equal(afterCorrection[0].effectiveFrom, "2025-02-15");
  assert.deepEqual(afterCorrection[0].profile, beforeCorrection[0].profile);
  const februaryCycle = await post(
    "/cycles",
    {
      contractNumber: "CTR-3",
      period: "2025-02",
      config: { ...config, cutoffStart: "2025-02-01", cutoffEnd: "2025-02-28" },
    },
    201,
  );
  assert.deepEqual(
    februaryCycle.state.roster.map(({ staffId }) => staffId),
    ["0001"],
  );
  const batchDate = {
    records: dateRecords(afterCorrection),
    effectiveFrom: "2025-04-04",
  };
  await post(datePath, { ...batchDate, effectiveFrom: "2025-02-30" }, 400);
  assert.deepEqual(await lookup(targets), afterCorrection);
  assert.deepEqual(await post(datePath, batchDate), { updated: 2 });
  const afterBatch = await lookup(targets);
  assert.ok(
    afterBatch.every(
      ({ effectiveFrom }) => effectiveFrom === batchDate.effectiveFrom,
    ),
  );
  assert.deepEqual(
    await post(datePath, { ...batchDate, records: dateRecords(afterBatch) }),
    { updated: 0 },
  );
  const correctedAssignments = (
    await pool.query(`
    SELECT contract_number, effective_from::text, effective_until::text, superseded
    FROM ecs_payroll_assignments WHERE staff_id='0001' AND effective_from >= '2025-02-01'
    ORDER BY effective_from, revision
  `)
  ).rows;
  assert.deepEqual(correctedAssignments, [
    {
      contract_number: "CTR-1",
      effective_from: "2025-02-01",
      effective_until: "2025-03-01",
      superseded: true,
    },
    {
      contract_number: "CTR-1",
      effective_from: "2025-02-01",
      effective_until: "2025-02-15",
      superseded: true,
    },
    {
      contract_number: "CTR-1",
      effective_from: "2025-02-01",
      effective_until: "2025-04-04",
      superseded: false,
    },
    {
      contract_number: "CTR-3",
      effective_from: "2025-02-15",
      effective_until: null,
      superseded: true,
    },
    {
      contract_number: "CTR-2",
      effective_from: "2025-03-01",
      effective_until: null,
      superseded: true,
    },
    {
      contract_number: "CTR-3",
      effective_from: "2025-03-01",
      effective_until: null,
      superseded: true,
    },
    {
      contract_number: "CTR-3",
      effective_from: "2025-04-04",
      effective_until: null,
      superseded: false,
    },
  ]);
  const dateAudit = (await call("/audit")).entries.filter(
    ({ action }) => action === "change manpower effective date",
  );
  assert.equal(dateAudit.length, 3);
  assert.equal(
    dateAudit.filter(({ newValue }) => newValue.effectiveFrom === "2025-04-04")
      .length,
    2,
  );
  assert.deepEqual(
    (await call(`/cycles/${februaryCycle.id}`)).cycle,
    februaryCycle,
  );
  assert.deepEqual(
    (await call(`/cycles/${correctedCycle.id}`)).cycle,
    correctedCycle,
  );
  assert.deepEqual(await call(cyclePath), closedWorkspace);
  console.log(
    "PASS: Single and batch effective-date changes, assignment boundaries, audit, stale edits, and saved payroll rosters.",
  );

  const today = malaysiaToday();
  const scheduledDate = addDays(today, 35);
  // A date can replace an earlier assignment with the same start or cut
  // through a prior range while retaining the original assignment revisions.
  await post(datePath, {
    effectiveFrom: "2025-02-01",
    records: dateRecords(afterBatch.slice(0, 1)),
  });
  await post(datePath, {
    effectiveFrom: "2025-01-15",
    records: dateRecords(await lookup(["0001"])),
  });
  assert.deepEqual(
    (
      await pool.query(`
      SELECT contract_number, effective_from::text, effective_until::text
      FROM ecs_payroll_assignments WHERE staff_id='0001' AND NOT superseded
      ORDER BY effective_from
    `)
    ).rows,
    [
      {
        contract_number: "CTR-1",
        effective_from: "2025-01-01",
        effective_until: "2025-01-15",
      },
      {
        contract_number: "CTR-3",
        effective_from: "2025-01-15",
        effective_until: null,
      },
    ],
  );
  const hitEarlierDate = await post(
    "/cycles",
    { ...create, contractNumber: "CTR-3" },
    201,
  );
  assert.deepEqual(
    hitEarlierDate.state.roster.map(({ staffId }) => staffId),
    ["0001"],
  );
  assert.deepEqual(
    (await call(`/cycles/${correctedCycle.id}`)).cycle,
    correctedCycle,
  );
  assert.deepEqual(await call(cyclePath), closedWorkspace);

  await post(datePath, {
    effectiveFrom: scheduledDate,
    records: dateRecords(await lookup(["NEW-STAFF"])),
  });
  const scheduleCutoff = (day) =>
    post(
      "/cycles",
      {
        contractNumber: "CTR-3",
        period: day.slice(0, 7),
        config: { ...config, cutoffStart: day, cutoffEnd: day },
      },
      201,
    );
  const beforeSchedule = await scheduleCutoff(today);
  const onSchedule = await scheduleCutoff(scheduledDate);
  assert.deepEqual(
    beforeSchedule.state.roster.map(({ staffId }) => staffId),
    ["0001"],
  );
  assert.deepEqual(
    onSchedule.state.roster.map(({ staffId }) => staffId),
    ["0001", "NEW-STAFF"],
  );
  console.log(
    "PASS: Effective dates can cross assignment history and schedule future payroll rosters.",
  );

  const deleteContract = "DELETE-TEST";
  const deleteRows = [
    {
      row: 2,
      values: {
        staffId: "DELETE-OLD",
        fullName: "Delete Older Staff",
        contractNumber: deleteContract,
      },
    },
    {
      row: 3,
      values: {
        staffId: "DELETE-TODAY",
        fullName: "Delete Same-Day Staff",
        contractNumber: deleteContract,
      },
    },
  ];
  for (const [index, row] of deleteRows.entries()) {
    const workbook = {
      rows: [row],
      effectiveFrom: index ? today : "2025-01-01",
    };
    const reviewed = await post("/import/preview", workbook);
    await post("/import/confirm", { ...workbook, token: reviewed.token });
  }
  const oldSnapshot = await post(
    "/cycles",
    { ...create, contractNumber: deleteContract },
    201,
  );
  assert.deepEqual(
    oldSnapshot.state.roster.map(({ staffId }) => staffId),
    ["DELETE-OLD"],
  );
  const removalWorkbook = { rows: deleteRows, effectiveFrom: today };
  const beforeRemovalPreview = await post("/import/preview", removalWorkbook);
  const [oldRecord, sameDayRecord] = await lookup([
    "DELETE-OLD",
    "DELETE-TODAY",
  ]);
  await remove("/manpower/DELETE-OLD", { version: oldRecord.version }, 403, 4);
  await remove("/manpower/DELETE-OLD", { version: oldRecord.version + 1 }, 409);
  await remove("/manpower/DELETE-OLD", { version: oldRecord.version });
  await remove("/manpower/DELETE-TODAY", { version: sameDayRecord.version });
  await remove("/manpower/DELETE-OLD", { version: oldRecord.version }, 404);
  assert.deepEqual(await lookup(["DELETE-OLD", "DELETE-TODAY"]), []);
  await post(
    "/import/confirm",
    { ...removalWorkbook, token: beforeRemovalPreview.token },
    409,
  );
  const removedPreview = await post("/import/preview", removalWorkbook);
  assert.equal(removedPreview.counts.invalid, 2);
  assert.match(removedPreview.rows[0].detail, /removed from the Master List/);
  await put(
    "/manpower/DELETE-OLD",
    {
      profile: oldRecord.profile,
      version: oldRecord.version,
      effectiveFrom: today,
    },
    409,
  );
  assert.deepEqual(
    (
      await pool.query(
        `
    SELECT staff_id, effective_until::text, superseded
    FROM ecs_payroll_assignments WHERE contract_number=$1 ORDER BY staff_id
  `,
        [deleteContract],
      )
    ).rows,
    [
      { staff_id: "DELETE-OLD", effective_until: today, superseded: false },
      { staff_id: "DELETE-TODAY", effective_until: null, superseded: true },
    ],
  );
  const pastCutoff = await post(
    "/cycles",
    { ...create, contractNumber: deleteContract, period: "2025-02" },
    201,
  );
  const nextCutoff = await post(
    "/cycles",
    {
      contractNumber: deleteContract,
      period: today.slice(0, 7),
      config: { ...config, cutoffStart: today, cutoffEnd: today },
    },
    201,
  );
  assert.deepEqual(pastCutoff.state.roster, oldSnapshot.state.roster);
  assert.deepEqual(nextCutoff.state.roster, []);
  assert.deepEqual(
    (await call(`/cycles/${oldSnapshot.id}`)).cycle,
    oldSnapshot,
  );
  assert.deepEqual(await call(cyclePath), closedWorkspace);
  const removals = (await call("/audit")).entries.filter(
    ({ action }) => action === "remove manpower from master list",
  );
  assert.deepEqual(
    removals.map(({ subject, actorId, newValue }) => [
      subject,
      actorId,
      newValue.removedOn,
    ]),
    [
      ["DELETE-TODAY", 1, today],
      ["DELETE-OLD", 1, today],
    ],
  );
  console.log(
    "PASS: Manpower deletion, permission and version checks, re-import protection, and preserved payroll history.",
  );

  const restoreOld = {
    profile: oldRecord.profile,
    version: null,
    effectiveFrom: today,
  };
  const tooEarly = await put(
    "/manpower/DELETE-OLD",
    { ...restoreOld, effectiveFrom: oldRecord.effectiveFrom },
    400,
  );
  assert.match(tooEarly.error, new RegExp(today));
  await put("/manpower/DELETE-OLD", restoreOld);
  await put("/manpower/DELETE-OLD", restoreOld, 409);
  await put("/manpower/DELETE-TODAY", {
    profile: { ...sameDayRecord.profile, contractNumber: "RESTORE-TEST" },
    version: null,
    effectiveFrom: today,
  });
  const [restoredOld, restoredSameDay] = await lookup([
    "DELETE-OLD",
    "DELETE-TODAY",
  ]);
  assert.deepEqual(restoredOld.profile, oldRecord.profile);
  assert.equal(restoredOld.version, oldRecord.version + 2);
  assert.equal(restoredSameDay.profile.contractNumber, "RESTORE-TEST");
  assert.equal(restoredSameDay.version, sameDayRecord.version + 2);
  const restoredAssignments = (
    await pool.query(`
    SELECT staff_id, contract_number, effective_until::text, superseded
    FROM ecs_payroll_assignments
    WHERE staff_id IN ('DELETE-OLD', 'DELETE-TODAY')
    ORDER BY staff_id, effective_from, revision
  `)
  ).rows;
  assert.deepEqual(restoredAssignments, [
    {
      staff_id: "DELETE-OLD",
      contract_number: deleteContract,
      effective_until: today,
      superseded: false,
    },
    {
      staff_id: "DELETE-OLD",
      contract_number: deleteContract,
      effective_until: null,
      superseded: false,
    },
    {
      staff_id: "DELETE-TODAY",
      contract_number: deleteContract,
      effective_until: null,
      superseded: true,
    },
    {
      staff_id: "DELETE-TODAY",
      contract_number: "RESTORE-TEST",
      effective_until: null,
      superseded: false,
    },
  ]);
  const restoredCycle = await post(
    "/cycles",
    {
      contractNumber: "RESTORE-TEST",
      period: nextCutoff.period,
      config: nextCutoff.config,
    },
    201,
  );
  assert.deepEqual(
    restoredCycle.state.roster.map(({ staffId }) => staffId),
    ["DELETE-TODAY"],
  );
  assert.deepEqual(
    (await call(`/cycles/${oldSnapshot.id}`)).cycle,
    oldSnapshot,
  );
  assert.deepEqual((await call(`/cycles/${nextCutoff.id}`)).cycle, nextCutoff);
  const restores = (await call("/audit")).entries.filter(
    ({ action }) => action === "restore manpower",
  );
  assert.deepEqual(
    restores.map(({ subject, oldValue }) => [subject, oldValue.removedOn]),
    [
      ["DELETE-TODAY", today],
      ["DELETE-OLD", today],
    ],
  );
  console.log(
    "PASS: Manual Add restores archived Staff IDs, preserves assignment revisions and saved payroll rosters, and records the restoration.",
  );

  await post(datePath, {
    effectiveFrom: scheduledDate,
    records: dateRecords([restoredOld]),
  });
  const [scheduledReturn] = await lookup(["DELETE-OLD"]);
  await remove("/manpower/DELETE-OLD", { version: scheduledReturn.version });
  assert.deepEqual(
    (
      await pool.query(`
      SELECT effective_from::text, effective_until::text
      FROM ecs_payroll_assignments WHERE staff_id='DELETE-OLD' AND NOT superseded
    `)
    ).rows,
    [{ effective_from: oldRecord.effectiveFrom, effective_until: today }],
  );
  await put("/manpower/DELETE-OLD", restoreOld);
  assert.equal((await lookup(["DELETE-OLD"]))[0].effectiveFrom, today);
  console.log(
    "PASS: Removing a scheduled staff member cancels the future assignment and ends the preceding assignment on the removal date.",
  );

  const payslipStaff = ["PAY-A", "PAY-B", "PAY-C"];
  const payslipRoster = {
    effectiveFrom: "2025-01-01",
    rows: payslipStaff.map((staffId, index) => ({
      row: index + 2,
      values: {
        staffId,
        fullName: `Payslip Staff ${index + 1}`,
        position: index === 0 ? "Roster Coordinator" : "Technician",
        contractNumber: "PAYSLIP-CHECK",
      },
    })),
  };
  const payslipRosterPreview = await post("/import/preview", payslipRoster);
  await post("/import/confirm", {
    ...payslipRoster,
    token: payslipRosterPreview.token,
  });
  let payslipCycle = await post(
    "/cycles",
    {
      ...create,
      contractNumber: "PAYSLIP-CHECK",
      config: { ...config, runTypes: [basic] },
    },
    201,
  );
  const payslipPath = `/cycles/${payslipCycle.id}`;
  async function updatePayslipCycle(command, status = 200, user = 1) {
    const response = await post(
      `${payslipPath}/actions`,
      { version: payslipCycle.version, command },
      status,
      user,
    );
    if (status === 200) payslipCycle = response;
  }
  await updatePayslipCycle(payslipChecklist(true, "PAY-A"), 409);
  await pool.query(
    `
    UPDATE ecs_payroll_cycles
    SET state = jsonb_set(state, '{workflow}', '"Approved"')
    WHERE id=$1
  `,
    [payslipCycle.id],
  );
  await updatePayslipCycle(payslipChecklist(true, "PAY-A"), 403, 2);
  await updatePayslipCycle(payslipChecklist(true, "PAY-A", "0001"), 404);
  await updatePayslipCycle(payslipChecklist(true, "PAY-A", "pay-a"), 400);
  assert.deepEqual((await call(payslipPath)).cycle.state.payslips, {});
  await updatePayslipCycle(payslipChecklist(true, "PAY-A", "PAY-B"));
  assert.deepEqual((await call(payslipPath)).summary.payslips, {
    expected: 3,
    generated: 2,
    issued: 0,
  });
  const payslipAudits = (await call(`/audit?cycle=${payslipCycle.id}`)).entries;
  assert.deepEqual(
    payslipAudits
      .filter(({ action }) => action === "payslipChecklist")
      .map(({ subject, actorId }) => [subject, actorId])
      .sort(),
    [
      ["PAY-A", 1],
      ["PAY-B", 1],
    ],
  );
  await updatePayslipCycle(payslipChecklist(false, "PAY-A", "PAY-B"));

  const unusedContract = await put(
    "/contracts",
    {
      contract: {
        ...registeredContract,
        number: "ZZ-DELETE",
        name: "Unused test contract",
      },
      version: null,
    },
    200,
  );
  await removeContract(unusedContract.number, unusedContract.version, 403, 2);
  await removeContract(unusedContract.number, unusedContract.version, 403, 5);
  await removeContract(unusedContract.number, unusedContract.version + 1, 409);

  const historyNumber = "ZZ-DELETE-HISTORY";
  const retainedNumber = "ZZ-KEEP-HISTORY";
  const addContractAssignment = (staffId, contractNumber, effectiveFrom, version) =>
    put(`/manpower/${staffId}`, {
      profile: { staffId, fullName: staffId, contractNumber, identity: "QA-ID" },
      effectiveFrom,
      version,
    });
  await addContractAssignment("DELETE-ONLY", historyNumber, "2025-01-01", null);
  await addContractAssignment("DELETE-IN", retainedNumber, "2025-01-01", null);
  await addContractAssignment("DELETE-IN", historyNumber, "2025-02-01", 1);
  await addContractAssignment("DELETE-OUT", historyNumber, "2025-01-01", null);
  await addContractAssignment("DELETE-OUT", retainedNumber, "2025-02-01", 1);
  const getContract = async (number) =>
    (await call("/dashboard")).contracts.find((contract) => contract.number === number);
  const activeHistory = await getContract(historyNumber);
  const getDeletionBlock = async (number) =>
    (await call("/dashboard")).contractDeletionBlocks[number];
  assert.match(await getDeletionBlock(historyNumber), /Set it to inactive/);
  await removeContract(historyNumber, activeHistory.version, 409);
  const inactiveHistory = await put("/contracts", {
    contract: { ...activeHistory, active: false },
    version: activeHistory.version,
  }, 200);
  assert.equal(await getDeletionBlock(historyNumber), null);
  const inactiveEmpty = await put("/contracts", {
    contract: { ...unusedContract, number: "ZZ-DELETE-EMPTY", active: false },
    version: null,
  }, 200);
  assert.equal(await getDeletionBlock(inactiveEmpty.number), null);
  await removeContract(inactiveEmpty.number, inactiveEmpty.version);
  assert.equal(await getContract(inactiveEmpty.number), undefined);
  const loadAssignments = async (number) =>
    (await pool.query(
      "SELECT * FROM ecs_payroll_assignments WHERE contract_number = $1 ORDER BY staff_id, effective_from, revision",
      [number],
    )).rows;
  const otherAssignments = await loadAssignments(retainedNumber);

  if (process.argv.includes("--browser")) {
    const { testEcsPayrollInBrowser } =
      await import("./ecs-payroll.browser.mjs");
    const largeRoster = Array.from({ length: 1000 }, (_, index) => ({
      staffId: `LARGE-${String(index + 1).padStart(4, "0")}`,
      fullName: `Large roster staff ${index + 1}`,
      position: "Technician",
      department: "",
      projectCode: "",
    }));
    const {
      rows: [{ id: largeRosterCycleId }],
    } = await pool.query(
      `INSERT INTO ecs_payroll_cycles
        (contract_number, contract_name, project_code, period, config, state, created_by)
       SELECT contract_number, contract_name, project_code, '2025-10', config,
         jsonb_set(state - 'processingRuns', '{roster}', $2::jsonb), created_by
       FROM ecs_payroll_cycles WHERE id = $1
       RETURNING id`,
      [payslipCycle.id, JSON.stringify(largeRoster)],
    );
    await testEcsPayrollInBrowser(origin, cookies[1], {
      payslipCycleId: payslipCycle.id,
      largeRosterCycleId,
    });
    assert.deepEqual(await call(cyclePath), closedWorkspace);
    assert.deepEqual(
      (await call("/manpower")).filter(
        ({ profile }) => profile.staffId === "ZZ-ABSENT",
      ),
      absent,
    );
  } else {
    await removeContract(unusedContract.number, unusedContract.version);
    await removeContract(historyNumber, inactiveHistory.version);
    await updatePayslipCycle(payslipChecklist(true, ...payslipStaff));
  }
  await removeContract(unusedContract.number, unusedContract.version, 404);
  const { rows: contractDeletionAudit } = await pool.query(
    "SELECT old_value, new_value FROM ecs_payroll_audit WHERE action = 'delete contract' AND subject = $1",
    [unusedContract.number],
  );
  assert.deepEqual(contractDeletionAudit, [
    { old_value: unusedContract, new_value: null },
  ]);
  assert.equal(await getContract(historyNumber), undefined);
  assert.deepEqual(await loadAssignments(historyNumber), []);
  assert.deepEqual(await loadAssignments(retainedNumber), otherAssignments);
  const { rows: remainingManpower } = await pool.query(
    "SELECT staff_id, profile, effective_from::text, version FROM ecs_payroll_manpower WHERE staff_id IN ('DELETE-IN', 'DELETE-ONLY', 'DELETE-OUT') ORDER BY staff_id",
  );
  assert.deepEqual(remainingManpower.map(({ staff_id }) => staff_id), [
    "DELETE-IN",
    "DELETE-OUT",
  ]);
  const [archivedByDeletion, retainedTransfer] = remainingManpower;
  assert.equal(archivedByDeletion.profile.contractNumber, retainedNumber);
  assert.equal(archivedByDeletion.profile.removedOn, malaysiaToday());
  assert.equal(archivedByDeletion.profile.identity, "QA-ID");
  assert.equal(archivedByDeletion.effective_from, "2025-01-01");
  assert.equal(archivedByDeletion.version, 3);
  assert.equal(retainedTransfer.profile.contractNumber, retainedNumber);
  assert.equal(retainedTransfer.profile.removedOn, undefined);
  assert.equal(retainedTransfer.version, 2);
  console.log("PASS: Contract deletion honors active status and preserves other contract assignments.");
  const completedPayslips = await call(payslipPath);
  assert.deepEqual(completedPayslips.summary.payslips, {
    expected: 3,
    generated: 3,
    issued: 0,
  });
  assert.deepEqual(completedPayslips.documents, []);
  payslipCycle = completedPayslips.cycle;
  await updatePayslipCycle({
    action: "payment",
    type: basic,
    value: basePayment,
  });
  await updatePayslipCycle({
    action: "check",
    key: "reconciliation",
    value: { done: true, documentId: null, remarks: "" },
  });
  await updatePayslipCycle({ action: "close" });
  assert.equal(payslipCycle.state.workflow, "Closed");
  console.log(
    "PASS: Contract-scoped payslip checklist saves individual and bulk confirmations, audits each change, and allows closure without an attachment.",
  );
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  await pool.end();
  await test.close();
}
