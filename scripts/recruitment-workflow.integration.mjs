import {syntheticUserSignature} from "./synthetic-user-signatures.mjs";
/** Synthetic HTTP integration suite. Self-created disposable local cluster; never reads DB env vars. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, mkdtemp, rm, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
const root = process.cwd(),
  require = createRequire(root + "/artifacts/api-server/package.json"),
  dbRequire = createRequire(root + "/lib/db/package.json");
const schema = `recruitment_qa_${Date.now()}`;
const qaDir = await mkdtemp(tmpdir() + "/lenog-recruitment-qa-");
const portProbe = createServer();
await new Promise((r) => portProbe.listen(0, "127.0.0.1", r));
const qaPort = portProbe.address().port;
await new Promise((r) => portProbe.close(r));
for (const [cmd, args] of [
  [
    "initdb",
    [
      "-D",
      qaDir + "/pg",
      "-A",
      "trust",
      "--no-locale",
      "--encoding=UTF8",
      "-U",
      "recruitment_qa",
    ],
  ],
  [
    "pg_ctl",
    [
      "-D",
      qaDir + "/pg",
      "-l",
      qaDir + "/postgres.log",
      "-o",
      `-h 127.0.0.1 -p ${qaPort} -k ${qaDir}`,
      "start",
    ],
  ],
]) {
  const p = spawnSync(cmd, args, { encoding: "utf8" });
  if (p.status !== 0)
    throw Error(
      `${cmd} failed: install local PostgreSQL test tools. ${p.stderr}`,
    );
}
const pool = new (dbRequire("pg").Pool)({
  connectionString: `postgresql://recruitment_qa@127.0.0.1:${qaPort}/postgres`,
  options: `-c search_path=${schema}`,
  max: 5,
});
let server;
let assertions = 0;
try {
  await pool.query(`CREATE SCHEMA ${schema}`);
  globalThis.__recruitmentDb = dbRequire("drizzle-orm/node-postgres").drizzle(
    pool,
  );
  globalThis.__recruitmentMail = {
    configured: false,
    error: null,
    sends: [],
    deferred: false,
    pending: [],
  };
  const build = await require("esbuild").build({
    stdin: {
      contents: `export {default as rrfWorkflow} from './artifacts/api-server/src/routes/rrfWorkflow';export {default as workflow} from './artifacts/api-server/src/routes/recruitmentWorkflow'; export {default as requests} from './artifacts/api-server/src/routes/hrmsRecruitment';export {default as employees} from './artifacts/api-server/src/routes/employees';export {default as training} from './artifacts/api-server/src/routes/hrmsTraining';export {default as survey} from './artifacts/api-server/src/routes/hrmsSurvey';export {default as dashboard} from './artifacts/api-server/src/routes/hrmsDashboard';export {default as trainingDirectory} from './artifacts/api-server/src/routes/hrmsTrainingDirectory';export {default as payroll} from './artifacts/api-server/src/routes/freelancePayroll';export {default as adminUsers} from './artifacts/api-server/src/routes/adminUsers';export {default as companies} from './artifacts/api-server/src/routes/companies';export {requireAuth} from './artifacts/api-server/src/middlewares/auth';export * as schema from './lib/db/src/schema';`,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    loader: { ".jpeg": "dataurl" },
    external: ["drizzle-orm", "drizzle-orm/pg-core"],
    plugins: [
      {
        name: "isolated-db-and-mail",
        setup(b) {
          b.onLoad({filter:/routes\/rrfWorkflow\.ts$/},async(args)=>({contents:(await readFile(args.path,'utf8')).replace('const status=error instanceof','if(!error.status && !(error instanceof z.ZodError))console.error("SYNTHETIC QA ERROR",error);const status=error instanceof'),loader:'ts'}));
          b.onResolve({ filter: /\/logger$/ }, () => ({
            path: "logger",
            namespace: "no-logs",
          }));
          b.onLoad({ filter: /.*/, namespace: "no-logs" }, () => ({
            contents:
              "const noop=()=>{};export const logger={info:noop,warn:noop,error:noop,debug:noop,child(){return this}};",
            loader: "js",
          }));
          b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
            path: "db",
            namespace: "qa",
          }));
          b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
            contents: `export * from '${root}/lib/db/src/schema';export * from '${root}/lib/db/src/edp';export const db=globalThis.__recruitmentDb;export const getUserBySessionToken=()=>{throw Error('No real session in QA')};`,
            loader: "ts",
            resolveDir: root,
          }));
          b.onResolve({ filter: /\/mailer$/ }, () => ({
            path: "mailer",
            namespace: "no-mail",
          }));
          b.onLoad({ filter: /.*/, namespace: "no-mail" }, () => ({
            contents: `export const readMailSettings=()=>globalThis.__recruitmentMail.configured?{host:'synthetic.invalid'}:null;export const sendMail=async m=>{const state=globalThis.__recruitmentMail;if(!state.configured)throw Error('External mail forbidden in QA');state.sends.push(m);if(state.deferred)return new Promise(resolve=>state.pending.push(resolve));return state.error;};export const escapeHtml=s=>s;export const sendMailInBackground=()=>{throw Error('External mail forbidden in QA')};`,
            loader: "js",
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", build.outputFiles[0].text)(
    dbRequire,
    mod,
    mod.exports,
  );
  const m = mod.exports;
  const { getTableConfig, PgDialect } = dbRequire("drizzle-orm/pg-core"),
    dialect = new PgDialect();
  for (const t of Object.values(m.schema)) {
    let config;
    try {
      config = getTableConfig(t);
    } catch {
      continue;
    }
    if (
      !config?.name ||
      (config.name.startsWith("hrms_rrf_") || config.name.startsWith("hrms_recruitment_") &&
        config.name !== "hrms_recruitment_requests")
    )
      continue;
    const columns = config.columns.map(
      (c) =>
        `"${c.name}" ${c.getSQLType()}${c.generated ? " GENERATED ALWAYS AS (" + dialect.sqlToQuery(typeof c.generated.as === "function" ? c.generated.as() : c.generated.as).sql + ") STORED" : ""}${c.primary ? " PRIMARY KEY" : ""}${c.notNull ? " NOT NULL" : ""}${c.isUnique ? " UNIQUE" : ""}${c.default !== undefined ? " DEFAULT " + (typeof c.default === "object" ? (typeof c.default.toQuery === "function" ? dialect.sqlToQuery(c.default).sql : Array.isArray(c.default) ? "'{}'" : "'" + JSON.stringify(c.default) + "'") : typeof c.default === "string" ? "'" + c.default + "'" : c.default) : ""}`,
    );
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
  }
  await pool.query(
    await readFile(
      root + "/lib/db/migrations/20261104_recruitment_workflow.sql",
      "utf8",
    ),
  );
  await pool.query(
    await readFile(
      root + "/lib/db/migrations/20261104_recruitment_qa_hardening.sql",
      "utf8",
    ),
  );
  await pool.query(await readFile(root + "/lib/db/migrations/20261104_rrf_seven_stage_workflow.sql", "utf8"));
  // The migration is independently tested verbatim in an owned public schema.
  // This suite uses a private schema, so map only its explicit namespace.
  await pool.query((await readFile(root + "/lib/db/migrations/20261112_employee_nric_generated_index.sql", "utf8")).replaceAll("public.", '"' + schema + '".'));
  const roles = {
    admin: 1,
    hr: 2,
    hod: 3,
    interviewer: 4,
    ceo: 5,
    signatory: 6,
    department: 7,
    viewer: 8,
    other: 9,
    unassigned: 10,
    hrNoSensitive: 11,
    hrAdmin:101,
  };
  for (const [name, id] of Object.entries(roles))
    await pool.query(
      "INSERT INTO users(id,first_name,last_name,company_type,email,phone,password_hash,role,status,module_access,module_view_only) VALUES($1,'Synthetic',$2,'lenog',$3,'+6000000000','disabled',$4,'approved',ARRAY['hrms'],$5)",
      [
        id,
        name,
        name + "@example.test",
        name === "admin" ? "super_admin" : name === "hrAdmin" ? "hr_super_admin" : "user",
        name === "viewer" ? ["hrms"] : [],
      ],
    );
  await pool.query(
    "INSERT INTO companies(id,name) VALUES(1,'Synthetic Company A'),(2,'Synthetic Company B')",
  );
  await pool.query(
    "INSERT INTO hrms_departments(id,name) VALUES(1,'Synthetic Hiring'),(2,'Synthetic IT')",
  );
  await pool.query(
    "INSERT INTO hrms_recruitment_requests(id,rrf_no,position,company_id,department_id,headcount,status) VALUES(1,'REPEATED','Engineer',1,1,2,'open'),(2,'REPEATED','Engineer',1,1,5,'open'),(3,'OTHER','Engineer',2,1,1,'open')",
  );
  const app = require("express")();
  app.use(require("express").json());
  app.use(async (req, _res, next) => {
    const id = roles[req.headers["x-qa-role"] ?? "hr"];
    if (id) {
      const {
        rows: [u],
      } = await pool.query("SELECT * FROM users WHERE id=$1", [id]);
      req.user = {
        ...u,
        firstName: u.first_name,
        lastName: u.last_name,
        companyType: u.company_type,
        id: u.id,
        role: u.role,
        status: u.status,
        moduleAccess: u.module_access,
        moduleViewOnly: u.module_view_only,
      };
    }
    next();
  });
  app.use(
    "/api",
    m.requireAuth,
    m.requests,
    m.workflow,
    m.rrfWorkflow,
    m.employees,
    m.training,
    m.survey,
    m.dashboard,
    m.trainingDirectory,
    m.payroll,
    m.adminUsers,
    m.companies,
  );
  app.use((err, _req, res, _next) =>
    res.status(500).json({ error: String(err) }),
  );
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/api/hrms/recruitment`;
  async function request(path, body, who = "hr", expected = 200, method) {
    const r = await fetch(base + path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        "x-qa-role": who,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const v = await r.json();
    assert.equal(r.status, expected, `${who} ${path}: ${JSON.stringify(v)}`);
    assertions++;
    return v;
  }
  // Provision only synthetic users through the actual User-module signature API.
  for(const userId of Object.values(roles)){
    const response=await fetch(base.replace('/hrms/recruitment',`/admin/users/${userId}/signature`),{method:'PATCH',headers:{'x-qa-role':'admin','Content-Type':'application/json'},body:JSON.stringify({image:syntheticUserSignature(userId)})});
    assert.equal(response.status,200,'Synthetic User-module signature setup');
  }
  for (const [who, responsibility, companyId, departmentId, sensitive] of [
    ["hr", "hr", 1, null, true],
    ["hr", "administrator", 1, null, false],
    ["hod", "hod", 1, 1, false],
    ["interviewer", "interviewer", 1, 1, false],
    ["ceo", "ceo", 1, null, true],
    ["signatory", "signatory", 1, null, false],
    ["department", "onboarding", 1, 2, false],
    ["viewer", "hr", 1, null, false],
    ["other", "hr", 2, null, true],
    ["hrNoSensitive", "hr", 1, null, false],
  ])
    await request(
      "/workflow/assignments",
      {
        userId: roles[who],
        companyId,
        departmentId,
        responsibility,
        sensitive,
        active: true,
      },
      "admin",
      201,
    );
  await request(
    "/workflow/assignments",
    {
      userId: roles.hod,
      companyId: 2,
      departmentId: 1,
      responsibility: "hr",
      sensitive: false,
      active: true,
    },
    "hr",
    403,
  );
  const template = async (kind, data) =>
    request(
      "/workflow/templates",
      {
        companyId: 1,
        kind,
        employmentType: "Permanent",
        name: "Synthetic " + kind,
        data,
      },
      "admin",
      201,
    );
  const offerTemplate = await template("offer", {
      body: "Synthetic employment terms. No legal signature applied.",
    }),
    checks = await template("preemployment", {
      requirements: [
        { kind: "identity", required: true, remarks: "Verify identity" },
        { kind: "academic", required: true, remarks: "Verify qualifications" },
        {
          kind: "medical",
          required: false,
          remarks: "Not required for this position",
        },
      ],
    }),
    onboarding = await template("onboarding", {
      categories: ["IT", "Administration", "HR"],
      tasks: ["IT", "Administration", "HR"].map((category) => ({
        category,
        title: category + " preparation",
        departmentId: 2,
        required: true,
        evidenceRequired: false,
      })),
    });
  const today = new Date().toISOString().slice(0, 10),
    pdf = Buffer.from("%PDF-1.4\nSynthetic QA document\n%%EOF");
  let person = 0;
  async function create(rrfId = 2) {
    person++;
    return request(
      "/applications",
      {
        candidate: {
          fullName: "Synthetic Candidate " + person,
          email: `candidate${person}@example.test`,
          phone: "+6000000000",
        },
        rrfId,
        companyId: 1,
        departmentId: 1,
        position: "Engineer",
        source: "Synthetic test",
        assignedUserId: roles.hr,
      },
      "hr",
      201,
    );
  }
  const profile = (a, who = "hr") =>
    request(`/applications/${a.id}`, undefined, who);
  async function act(
    a,
    action,
    input = {},
    who = "hr",
    expected = 200,
    key = randomUUID(),
  ) {
    const current = (await profile(a, who)).application;
    return request(
      `/applications/${a.id}/actions/${action}`,
      { version: current.version, requestKey: key, input },
      who,
      expected,
    );
  }
  async function upload(a, kind, verify = true) {
    const r = await fetch(
      `${base}/applications/${a.id}/documents?kind=${kind}`,
      {
        method: "POST",
        headers: {
          "x-qa-role": "hr",
          "content-type": "application/pdf",
          "x-file-name": `${kind}.pdf`,
        },
        body: pdf,
      },
    );
    const d = await r.json();
    assert.equal(r.status, 201, JSON.stringify(d));
    assertions++;
    if (verify)
      await request(`/applications/${a.id}/documents/${d.id}/verify`, {
        remarks: "Synthetic verification",
      });
    return d;
  }
  async function stage2(a) {
    await act(a, "submit-application", {}, "hr", 400);
    await upload(a, "cv");
    await upload(a, "application_form");
    return act(a, "submit-application");
  }
  async function stage3(a) {
    await stage2(a);
    return act(a, "complete-screening", {
      screeningDate: today,
      qualificationAssessment: "Suitable qualification",
      experienceAssessment: "Suitable experience",
      comments: "Synthetic screen",
      decision: "shortlisted",
      hodId: roles.hod,
    });
  }
  async function stage6(a) {
    await stage3(a);
    await act(
      a,
      "submit-hod-review",
      { reviewed: false, decision: "proceed", remarks: "Test" },
      "hod",
      400,
    );
    await act(
      a,
      "submit-hod-review",
      {
        reviewed: true,
        decision: "proceed",
        remarks: "Reviewed documents",
        scheduledAt: today + "T12:00:00.000Z",
        duration: 60,
        interviewerIds: [roles.interviewer],
        mode: "online",
        venue: "https://example.test/meeting",
      },
      "hod",
    );
    await act(a, "acknowledge-interview", {
      venue: "https://example.test/meeting",
    });
    await act(a, "send-invitation", {
      subject: "Synthetic invitation",
      message: "Synthetic interview details",
    });
    let p = await profile(a);
    let c = p.communications.find((c) => c.kind === "interview_invitation");
    const result = await request(`/communications/${c.id}/send`, {});
    assert.equal(result.status, "pending");
    assertions++;
    await act(a, "confirm-invitation", {
      manualEvidence: "Synthetic manual invitation recorded; no message sent",
    });
    await upload(a, "paei");
    await upload(a, "disc");
    await act(a, "record-assessments", {
      remarks: "No invented assessment scoring",
    });
    await act(a, "record-reminder", {
      manualEvidence: "Synthetic manual action; no message sent",
    });
    await act(
      a,
      "submit-evaluation",
      {
        attendance: "attended",
        technicalAssessment: "Suitable",
        experienceAssessment: "Suitable",
        communicationAssessment: "Suitable",
        jobSuitability: "Suitable",
        comments: "Synthetic interview",
        recommendation: "hire",
      },
      "interviewer",
    );
    return a;
  }
  const hiringPackage = {
    position: "Engineer",
    basicSalary: 5000,
    allowances: [{ name: "Travel", amount: 200 }],
    employmentType: "Permanent",
    joiningDate: today,
    workLocation: "Synthetic office",
    plantRequired: false,
    plantRequirements: "Not required",
    ppeRequired: false,
    ppeRequirements: "Not required",
    additionalInformation: "Synthetic terms",
  };
  async function stage8(a, revision = false) {
    await stage6(a);
    await act(
      a,
      "decide-interview",
      { decision: "hired", remarks: "Recommend to CEO" },
      "hod",
    );
    await act(
      a,
      "submit-recommendation",
      { package: hiringPackage, ceoId: roles.ceo },
      "hod",
    );
    await act(a, "check-recommendation", { remarks: "Complete" });
    await act(
      a,
      "approve-recommendation",
      { decision: "approved", remarks: "Admin is not CEO" },
      "admin",
      404,
    );
    if (revision) {
      await act(
        a,
        "approve-recommendation",
        { decision: "returned", remarks: "Revise allowance" },
        "ceo",
      );
      await act(
        a,
        "submit-recommendation",
        {
          package: {
            ...hiringPackage,
            allowances: [{ name: "Travel", amount: 250 }],
          },
          ceoId: roles.ceo,
        },
        "hod",
      );
      await act(a, "check-recommendation", { remarks: "Rechecked" });
    }
    await act(
      a,
      "approve-recommendation",
      { decision: "approved", remarks: "Approved package" },
      "ceo",
    );
    return a;
  }
  async function stage9(a, revision = false) {
    await stage8(a, revision);
    const d = await upload(a, "offer_pdf");
    await act(a, "prepare-offer", {
      templateId: offerTemplate.id,
      documentId: d.id,
      signatoryId: roles.signatory,
    });
    await act(
      a,
      "issue-offer",
      {
        method: "manual",
        subject: "Offer",
        message: "Offer",
        manualEvidence: "Test",
      },
      "hr",
      400,
    );
    await act(a, "submit-offer", { remarks: "Please approve" });
    await act(
      a,
      "approve-offer",
      { decision: "returned", remarks: "Correct letter wording" },
      "signatory",
    );
    const d2 = await upload(a, "offer_pdf");
    await act(a, "prepare-offer", {
      templateId: offerTemplate.id,
      documentId: d2.id,
      signatoryId: roles.signatory,
    });
    await act(a, "submit-offer", { remarks: "Revised offer" });
    await act(
      a,
      "approve-offer",
      { decision: "approved", remarks: "Approved letter" },
      "signatory",
    );
    await act(a, "issue-offer", {
      method: "manual",
      subject: "Synthetic offer",
      message: "Synthetic offer package",
      manualEvidence: "Documented QA manual handover; no real communication",
    });
    const signed = await upload(a, "signed_offer");
    await act(a, "record-acceptance", {
      decision: "accepted",
      signedDocumentId: signed.id,
      remarks: "Accepted",
      checklistTemplateId: checks.id,
    });
    return a;
  }
  async function stage11(a, revision = false) {
    await stage9(a, revision);
    const tasks = ["IT", "Administration", "HR"].map((category) => ({
      category,
      title: category + " preparation",
      departmentId: 2,
      assignedUserId: roles.department,
      dueDate: today,
      required: true,
      evidenceRequired: false,
    }));
    await act(
      a,
      "initiate-onboarding",
      { templateId: onboarding.id, tasks },
      "hr",
      400,
    );
    let p = await profile(a);
    for (const q of p.requirements.filter((q) => q.required)) {
      const d = await upload(a, q.kind, false);
      await act(a, "verify-requirement", {
        requirementId: q.id,
        status: "verified",
        documentId: d.id,
        remarks: "Verified synthetic record",
      });
    }
    await act(a, "initiate-onboarding", { templateId: onboarding.id, tasks });
    p = await profile(a);
    await act(a, "complete-onboarding", { remarks: "Not yet" }, "hr", 400);
    for (const t of p.tasks)
      await act(
        a,
        "update-task",
        { taskId: t.id, status: "completed", remarks: "Synthetic completion" },
        "department",
      );
    await act(a, "confirm-joining", {
      joinedOn: today,
      remarks: "Synthetic joining confirmed",
    });
    return act(a, "complete-onboarding", { remarks: "All tasks reviewed" });
  }
  // A, F, G, H, K: full workflow, both revision loops and critical bypasses.
  const successful = await create(1);
  await stage11(successful, true);
  const conversion = {
    mode: "create",
    confirmed: true,
    empCode: "SYNTH-001",
    classification: "FTE",
    mappingReason:
      "HR explicitly confirms permanent request maps to FTE for this engagement",
    nric: "SYNTHETIC-001",
  };
  const [converted, concurrent] = await Promise.all([
    act(successful, "convert-employee", conversion),
    act(successful, "convert-employee", conversion),
  ]);
  assert.equal(converted.employeeId, concurrent.employeeId);
  assertions++;
  assert.equal(converted.outcome, "completed");
  const convertedAgain = await act(successful, "convert-employee", conversion);
  assert.equal(converted.employeeId, convertedAgain.employeeId);
  assertions += 2;
  const {
    rows: [totals],
  } = await pool.query(
    "SELECT (SELECT count(*) FROM employees)::int AS employees,(SELECT count(*) FROM employee_employment_history)::int AS histories",
  );
  assert.deepEqual(totals, { employees: 1, histories: 1 });
  assertions++;
  // B: rejection affects application only.
  const b = await create();
  await stage2(b);
  await act(b, "complete-screening", {
    screeningDate: today,
    qualificationAssessment: "Insufficient",
    experienceAssessment: "Insufficient",
    comments: "Reason retained",
    decision: "not_shortlisted",
  });
  assert.equal((await profile(b)).application.outcome, "not_shortlisted");
  assert.equal((await request("/requests/2")).status, "open");
  assertions += 2;
  // C: mandatory review and remarks.
  const c = await create();
  await stage3(c);
  await act(
    c,
    "submit-hod-review",
    { reviewed: true, decision: "do_not_proceed", remarks: "" },
    "hod",
    400,
  );
  await act(
    c,
    "submit-hod-review",
    {
      reviewed: true,
      decision: "do_not_proceed",
      remarks: "Not selected for interview",
    },
    "hod",
  );
  assert.equal(
    (await profile(c)).application.outcome,
    "not_selected_for_interview",
  );
  assertions++;
  // D and E: KIV searchable, reactivation audited, unsuccessful preserves evaluations.
  const kiv = await create();
  await stage6(kiv);
  await act(
    kiv,
    "decide-interview",
    { decision: "kiv", remarks: "Talent pool" },
    "hod",
  );
  assert.equal(
    (await request("/applications?status=kiv")).some((a) => a.id === kiv.id),
    true,
  );
  await act(kiv, "reactivate", { reason: "Position reconsidered" });
  await act(
    kiv,
    "decide-interview",
    { decision: "unsuccessful", remarks: "Final decision" },
    "hod",
  );
  assert.equal((await profile(kiv)).evaluations.length, 1);
  assertions += 2;
  // I: second joined hire fills one RRF with separate employee references.
  const second = await create(1);
  await stage11(second);
  await act(second, "convert-employee", {
    ...conversion,
    empCode: "SYNTH-002",
    nric: "SYNTHETIC-002",
  });
  const report = await request("/workflow/overview");
  const hc = report.headcount.find((r) => r.rrfId === 1);
  assert.deepEqual([hc.headcount, hc.joined, hc.remainingToJoin], [2, 2, 0]);
  assert.equal((await request("/requests/1")).status, "completed");
  assertions += 2;
  // J: company isolation, view-only writes, private documents and formal roles.
  assert.equal(
    (await request("/applications?companyId=1", undefined, "other")).length,
    0,
  );
  assertions++;
  await request(`/applications/${successful.id}`, undefined, "other", 404);
  await request(`/applications/${successful.id}`, undefined, "unassigned", 404);
  await request(
    "/applications",
    {
      candidate: { fullName: "No", email: "no@example.test", phone: "123" },
      rrfId: 2,
      companyId: 1,
      departmentId: 1,
      position: "Engineer",
      source: "QA",
      assignedUserId: roles.hr,
    },
    "viewer",
    403,
  );
  const privateApp = await create();
  await stage9(privateApp);
  const identity = await upload(privateApp, "identity", false);
  const noSensitive = await profile(privateApp, "hrNoSensitive");
  assert.equal(
    noSensitive.documents.some((d) => d.id === identity.id),
    false,
  );
  assertions++;
  await request(
    `/documents/${identity.id}/download`,
    undefined,
    "interviewer",
    404,
  );
  await request(
    `/documents/${identity.id}/download`,
    undefined,
    "hrNoSensitive",
    404,
  );
  const ip = await profile(privateApp, "interviewer");
  assert.equal(ip.recommendations.length, 0);
  assert.equal(ip.offers.length, 0);
  assertions += 2;
  const sensitiveAttempt = await fetch(
    `${base}/applications/${privateApp.id}/documents?kind=medical`,
    {
      method: "POST",
      headers: {
        "x-qa-role": "hrNoSensitive",
        "content-type": "application/pdf",
        "x-file-name": "medical.pdf",
      },
      body: pdf,
    },
  );
  assert.equal(sensitiveAttempt.status, 403);
  assertions++;
  await request("/requests/1", undefined, "other", 404);
  assert.equal(
    (await request("/requests", undefined, "other")).every(
      (r) => r.companyId === 2,
    ),
    true,
  );
  assertions++;
  await assert.rejects(
    pool.query("UPDATE hrms_recruitment_requests SET headcount=1 WHERE id=1"),
    /headcount/,
  );
  assertions++;
  await assert.rejects(
    pool.query(
      "UPDATE hrms_recruitment_offers SET data='{}' WHERE application_id=$1",
      [successful.id],
    ),
    /immutable/,
  );
  assertions++;
  const approvedDoc = (await profile(successful)).offers.at(-1).documentId;
  await assert.rejects(
    pool.query(
      "UPDATE hrms_recruitment_documents SET data='tampered' WHERE id=$1",
      [approvedDoc],
    ),
    /immutable/,
  );
  assertions++;
  // Explicit employee linking preserves the single current history period.
  let pp = await profile(privateApp);
  for (const q of pp.requirements.filter((q) => q.required)) {
    const doc = await upload(privateApp, q.kind, false);
    await act(privateApp, "verify-requirement", {
      requirementId: q.id,
      status: "verified",
      documentId: doc.id,
      remarks: "Verified synthetic requirement",
    });
  }
  const linkTasks = ["IT", "Administration", "HR"].map((category) => ({
    category,
    title: category + " preparation",
    departmentId: 2,
    assignedUserId: roles.department,
    dueDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    required: true,
    evidenceRequired: true,
  }));
  await act(privateApp, "initiate-onboarding", {
    templateId: onboarding.id,
    tasks: linkTasks,
  });
  const overdueFirst = await request("/workflow/overdue-notifications", {}),
    overdueRepeat = await request("/workflow/overdue-notifications", {});
  assert.equal(overdueFirst.created, 3);
  assert.equal(overdueRepeat.created, 0);
  assertions += 2;
  pp = await profile(privateApp, "department");
  assert.equal(pp.documents.length, 0);
  assert.equal(pp.evaluations.length, 0);
  assertions += 2;
  for (const task of pp.tasks) {
    await act(
      privateApp,
      "update-task",
      { taskId: task.id, status: "completed", remarks: "Evidence missing" },
      "department",
      400,
    );
    const r = await fetch(
      `${base}/applications/${privateApp.id}/documents?kind=evidence&taskId=${task.id}`,
      {
        method: "POST",
        headers: {
          "x-qa-role": "department",
          "content-type": "application/pdf",
          "x-file-name": "evidence.pdf",
        },
        body: pdf,
      },
    );
    assert.equal(r.status, 201);
    assertions++;
    await act(
      privateApp,
      "update-task",
      { taskId: task.id, status: "completed", remarks: "Task complete" },
      "department",
    );
  }
  await act(privateApp, "confirm-joining", {
    joinedOn: today,
    remarks: "Confirmed",
  });
  await act(privateApp, "complete-onboarding", { remarks: "Complete" });
  await act(
    privateApp,
    "convert-employee",
    {
      ...conversion,
      classification: "ICS",
      empCode: "SYNTH-FIXED",
      nric: "SYNTH-FIXED",
    },
    "hr",
    400,
  );
  await act(privateApp, "convert-employee", conversion, "hr", 400);
  await act(privateApp, "convert-employee", {
    ...conversion,
    mode: "link",
    employeeId: converted.employeeId,
  });
  const {
    rows: [linkedCounts],
  } = await pool.query(
    "SELECT (SELECT count(*) FROM employees)::int AS employees,(SELECT count(*) FROM employee_employment_history)::int AS histories",
  );
  assert.deepEqual(linkedCounts, { employees: 2, histories: 2 });
  assertions++;
  const bypass = await fetch(`${base}/applications/${privateApp.id}`, {
    method: "PATCH",
    headers: { "x-qa-role": "hr", "content-type": "application/json" },
    body: JSON.stringify({ stage: 11, approvalStatus: "approved" }),
  });
  assert.equal(bypass.status, 404);
  assertions++;
  await assert.rejects(
    pool.query(
      "UPDATE hrms_recruitment_audit_events SET action='tamper' WHERE application_id=$1",
      [successful.id],
    ),
    /immutable/,
  );
  await assert.rejects(
    pool.query(
      "UPDATE hrms_recruitment_recommendations SET data='{}' WHERE application_id=$1 AND status='approved'",
      [successful.id],
    ),
    /immutable/,
  );
  assertions += 2;
  // L: read existing directory, RRF summaries, training and satisfaction APIs on synthetic schema.
  for (const path of [
    "/api/hrms/employees",
    "/api/hrms/recruitment/requests",
    "/api/hrms/recruitment/summary",
    "/api/hrms/recruitment/unlinked",
    "/api/hrms/courses",
    "/api/hrms/training/sessions",
    "/api/hrms/survey/rounds",
    "/api/hrms/dashboard",
    "/api/hrms/training/directory",
    "/api/hr-administration/payroll",
    "/api/admin/users",
  ]) {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      headers: { "x-qa-role": "admin" },
    });
    assert.equal(r.status, 200, path + ": " + (await r.text()));
    assertions++;
  }
  if (process.env.RECRUITMENT_INDEPENDENT === "1") {
    const { recruitmentIndependentQa } =
      await import("./recruitment-independent-qa.mjs");
    await recruitmentIndependentQa({
      pool,
      base,
      roles,
      request,
      act,
      profile,
      upload,
      create,
      stage3,
      stage6,
      stage8,
      stage9,
      stage11,
      offerTemplate,
      checks,
      onboarding,
      privateApp,
      conversion,
      pdf,
      today,
      mail: globalThis.__recruitmentMail,
    });
  }
  if (process.env.RECRUITMENT_REGRESSION === "1") {
    const { recruitmentDomainRegression } =
      await import("./recruitment-domain-regression.mjs");
    await recruitmentDomainRegression(
      `postgresql://recruitment_qa@127.0.0.1:${qaPort}/postgres?options=${encodeURIComponent("-c search_path=" + schema)}`,
    );
  }
  if(process.env.RRF_SEVEN_STAGE === "1"){const {rrfSevenStageQa}=await import("./rrf-seven-stage-qa.mjs");await rrfSevenStageQa({request,pool,roles,base,pdf,today});const {rrfAdminDelegationQa}=await import("./rrf-admin-delegation-qa.mjs");await rrfAdminDelegationQa({request,pool,roles,base,pdf,today});const {rrfUserApproverQa}=await import("./rrf-user-approver-qa.mjs");await rrfUserApproverQa({request,pool,roles,base,pdf,today});const {rrfUserSignatureQa}=await import("./rrf-user-signature-qa.mjs");await rrfUserSignatureQa({request,pool,roles,base,today});}
  if (process.env.RECRUITMENT_BROWSER === "1") {
    const draft = await create();
    app.get("/api/auth/me", (req, res) => res.json({ user: req.user }));
    // Serve a stable snapshot: unrelated builds may replace dist while the
    // browser is navigating between actor roles.
    await cp(root + "/artifacts/data-app/dist/public", qaDir + "/web", {
      recursive: true,
    });
    app.use(require("express").static(qaDir + "/web"));
    app.get(/^(?!\/api).*/, (_req, res) =>
      res.sendFile(qaDir + "/web/index.html"),
    );
    const { recruitmentBrowserSmoke } =
      await import("./recruitment-browser-smoke.mjs");
    await recruitmentBrowserSmoke(
      `http://127.0.0.1:${server.address().port}`,
      qaDir,
      draft.id,
      process.env.RECRUITMENT_INDEPENDENT === "1"
        ? {
            roles,
            rrfId: (
              await request(
                "/requests",
                {
                  rrfNo: "BROWSER-E2E",
                  position: "Engineer",
                  companyId: 1,
                  departmentId: 1,
                  employmentType: "Permanent",
                  headcount: 1,
                  status: "open",
                },
                "hr",
                201,
              )
            ).id,
            offerTemplateId: offerTemplate.id,
            checklistTemplateId: checks.id,
            onboardingTemplateId: onboarding.id,
            mail: globalThis.__recruitmentMail,
            pool,
          }
        : undefined,
    );
  }
  console.log(
    `PASS: recruitment synthetic HTTP integration; ${assertions} checks. A–K covered; L API smoke coverage (not full browser regression). No outbound messages.`,
  );
} finally {
  if (server) await new Promise((r) => server.close(r));
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
  spawnSync("pg_ctl", ["-D", qaDir + "/pg", "-m", "fast", "stop"], {
    stdio: "ignore",
  });
  await rm(qaDir, { recursive: true, force: true });
  delete globalThis.__recruitmentDb;
  delete globalThis.__recruitmentMail;
}
