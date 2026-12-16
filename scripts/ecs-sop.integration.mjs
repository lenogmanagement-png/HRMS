/** ECS Payroll Review & Approval (SOP) end to end, against an owned, disposable
 * database and a fake ODOS that records what HRMS sends it.
 *
 *   node scripts/ecs-sop.integration.mjs   (after building the API)
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createPayrollTestDatabase } from "./payroll-test-database.mjs";

const test = await createPayrollTestDatabase();
const require = createRequire(new URL("../lib/db/package.json", import.meta.url));
const XLSX = createRequire(new URL("../artifacts/data-app/package.json", import.meta.url))("xlsx");
const pool = new (require("pg").Pool)({ connectionString: test.url });
const env = { ...process.env, APP_DATABASE_URL: test.url };
const api = "/api/hr-administration/external/payroll-process-tracking/sop";
const secret = randomBytes(32).toString("hex");

/* ── A fake ODOS: contract list for HRMS's check, and a push receiver. ── */
const received = [];
const odos = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.headers.authorization !== `Bearer ${secret}` && req.method === "GET") {
      res.writeHead(401).end("{}");
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/api/integrations/hrms/v1/icp/contracts")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          contracts: [
            // ODOS numbers contracts by the client's reference; the Infotech code never appears.
            { id: 11, label: "PCG2/2026/PCMSB/MAINT/TP-NI/1012 · Workshop", ctrNumber: "PCG2/2026/PCMSB/MAINT/TP-NI/1012", client: "PCMSB", description: null, dailyManpowerSrfs: 0 },
            { id: 12, label: "PSB/2023/PCMSB/MAINT/TP-NI/1165 · QA", ctrNumber: "PSB/2023/PCMSB/MAINT/TP-NI/1165", client: "PCMSB", description: null, dailyManpowerSrfs: 0 },
            { id: 13, label: "CTR-00024344_TP-NI 1004 · Fertiliser", ctrNumber: "CTR-00024344_TP-NI 1004", client: "PCFSB", description: null, dailyManpowerSrfs: 0 },
          ],
        }),
      );
      return;
    }
    if (req.method === "POST") {
      received.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
      return;
    }
    res.writeHead(404).end("{}");
  });
});
await new Promise((r) => odos.listen(0, "127.0.0.1", r));
const odosUrl = `http://127.0.0.1:${odos.address().port}/api/integrations/hrms/v1/external-manpower`;

/* ── Infotech files, built like the real report (dummy people). ── */
const subHeaders = ["No.", "Code", "Emp. Name", "Tot. Sal", "OT Amt", "Shift", "Amount", "Add", "No Pay", "Bonus", "Gross", "Ded", "Emplyr", "Emp", "Total", "Emplyr", "Emp", "Total", "Emplyr", "Emp", "Total", "SKBBK", "HRDF", "Zakat", "Emplyr", "Emp", "Total", "CP38 Amount", "NettWgs"];
const groupHeaders = [null, null, null, null, null, "Allow", "Rest/PH", "Allowance", "Deduction", null, null, "Deduction", "EPF Contribution", null, null, "SOCSO Contribution", null, null, "EIS Contribution", null, null, null, null, null, "PCB Contribution", null, null, null, null];
/** One worker: [code, name, basic, ot, ded, epfEmp, socsoEmp, eisEmp, pcbEmp]. */
function workerRow(no, [code, name, basic, ot, ded, epf, socso, eis, pcb]) {
  const gross = basic + ot;
  const epfEr = Math.round(basic * 13) / 100;
  const nett = Math.round((gross - ded - epf - socso - eis - pcb) * 100) / 100;
  return [no, `  ${code}`, name, basic, ot, 0, 0, 0, 0, 0, gross, ded, epfEr, epf, epfEr + epf, 76.15, socso, 76.15 + socso, 8.7, eis, 8.7 + eis, 0, 44, 0, 0, pcb, pcb, 0, nett];
}
function sum(rows, label) {
  const out = Array(29).fill(null);
  out[2] = label;
  for (let c = 3; c < 29; c++) out[c] = Math.round(rows.reduce((t, r) => t + r[c], 0) * 100) / 100;
  return out;
}
function infotech(month, groups, { breakNett = false } = {}) {
  const rows = [
    [],
    [],
    [`Monthly PayRoll Summary Detailed Report (By Extra Classification) End Pay - MONTH [${month}]`],
    [],
    ["Date : 08/12/2026"],
    groupHeaders,
    subHeaders,
    ["Company Name : Lenog Sdn Bhd"],
  ];
  const all = [];
  let no = 1;
  for (const [code, name, workers] of groups) {
    rows.push([`Extra Classification Code : 007    Extra Classification Name: ${code} ${name}`]);
    const ws = workers.map((w) => workerRow(no++, w));
    if (breakNett) ws[0][28] += 5;
    rows.push(...ws, sum(ws, "Sub Total:"));
    all.push(...ws);
  }
  rows.push(sum(all, "Grand Total:"));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Report");
  const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
  const parsed = XLSX.read(buffer);
  const cells = XLSX.utils.sheet_to_json(parsed.Sheets[parsed.SheetNames[0]], { header: 1, raw: true, defval: null, blankrows: false });
  return { fileName: `PayrollSummary_${month.replace(/\W/g, "")}.xlsx`, fileBase64: buffer.toString("base64"), cells };
}
const A = ["QA001", "ALPHA TESTER", 4400, 0, 484, 0, 21.75, 8.7, 32.65];
const B = ["QA002", "BRAVO TESTER", 4000, 0, 0, 440, 19.75, 7.9, 0];
const C = ["QA003", "CHARLIE TESTER", 3000, 0, 0, 330, 14.75, 5.9, 0];
const basicFile = infotech("November- 2026", [
  ["C25-007", "PDB HSE TECHNICIAN OPERATION SUPPORT", [A, B]],
  ["C26-100", "QA SUPPORT", [C]],
]);
const otOnlyA = infotech("November- 2026", [
  ["C25-007", "PDB HSE TECHNICIAN OPERATION SUPPORT", [["QA001", "ALPHA TESTER", 0, 350.5, 0, 38.5, 0, 0, 0]]],
]);
const otLateB = infotech("November- 2026", [
  ["C25-007", "PDB HSE TECHNICIAN OPERATION SUPPORT", [["QA002", "BRAVO TESTER", 0, 0, 0, 0, 0, 0, 0]]],
]);

let server;
try {
  execFileSync("pnpm", ["--filter", "@workspace/db", "push-force"], { env, stdio: "pipe" });
  // The shipped migration must apply cleanly over a pushed schema.
  for (const file of ["20261216_ecs_sop.sql", "20261216_ecs_sop_contract_links.sql", "20261216_ecs_sop_multi_contract.sql"]) {
    await pool.query(await readFile(`lib/db/migrations/${file}`, "utf8"));
    await pool.query(await readFile(`lib/db/migrations/${file}`, "utf8"));
  }
  // As in production: the ECS contract already exists under its full name, with one worker on it.
  const fullC25 = "C25-007 PDB HSE TECHNICIAN OPERATION SUPPORT";
  await pool.query("INSERT INTO ecs_payroll_contracts(number,name,project_code,defaults) VALUES ($1,$1,'','{}')", [fullC25]);
  await pool.query(
    "INSERT INTO ecs_payroll_manpower(staff_id,profile,effective_from) VALUES ('QA002',$1,'2026-10-01')",
    [JSON.stringify({ staffId: "QA002", fullName: "BRAVO TESTER", contractNumber: fullC25, identity: "", position: "", department: "", employmentStatus: "Active", joined: null, left: null, projectCode: "" })],
  );

  const probe = createNetServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["artifacts/api-server/dist/index.mjs"], {
    env: { ...env, PORT: String(port), ODOS_SYNC_URL: odosUrl, ODOS_SYNC_SECRET: secret },
    stdio: "inherit",
  });

  const staff = [
    ["Operator", true, ["hr-administration"], []],
    ["Reviewer", false, ["hr-administration"], []],
    ["Approver", false, ["hr-administration"], []],
    ["Outsider", false, ["hr-administration"], []],
    ["Viewer", false, ["hr-administration"], ["hr-administration"]],
  ];
  const cookies = [""];
  const ids = {};
  for (const [name, payrollHr, access, viewOnly] of staff) {
    const {
      rows: [{ id }],
    } = await pool.query(
      `INSERT INTO users(first_name,last_name,company_type,email,phone,password_hash,status,is_payroll_hr,module_access,module_view_only)
       VALUES ($1,'QA','lenog',$2,'','invalid','approved',$3,$4,$5) RETURNING id`,
      [name, `sop-${cookies.length}@example.test`, payrollHr, access, viewOnly],
    );
    ids[name] = id;
    const token = randomBytes(32).toString("hex");
    await pool.query("INSERT INTO sessions(token,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')", [token, id]);
    cookies[id] = `session=${token}`;
  }
  const { Operator: op, Reviewer: rv, Approver: ap, Outsider: out, Viewer: viewer } = ids;
  for (let attempt = 0; ; attempt++) {
    try {
      if ((await fetch(origin + "/api/healthz")).ok) break;
    } catch {}
    if (attempt === 60 || server.exitCode !== null) throw new Error("The QA API failed to start.");
    await new Promise((r) => setTimeout(r, 100));
  }

  async function call(path, { user = op, method = "GET", body, status = 200, raw = false } = {}) {
    const response = await fetch(origin + api + path, {
      method,
      headers: {
        Cookie: cookies[user],
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (raw) {
      assert.equal(response.status, status, `${method} ${path}`);
      return response;
    }
    const data = await response.json().catch(() => null);
    assert.equal(response.status, status, `${method} ${path} for user ${user}: ${JSON.stringify(data)}`);
    return data;
  }
  const post = (path, body, status = 200, user = op) => call(path, { method: "POST", body, status, user });
  const detail = (id, user = op, status = 200) => call(`/submissions/${id}`, { user, status });
  const act = async (id, action, user, extra = {}, status = 200) => {
    const d = await detail(id, user);
    return post(`/submissions/${id}/actions`, { action, lockVersion: d.submission.lockVersion, ...extra }, status, user);
  };

  /* Signatory lists: HR maintains them. */
  await call("/signatories", { method: "PUT", body: { reviewers: [rv], approvers: [ap] }, user: out, status: 403 });
  await call("/signatories", { method: "PUT", body: { reviewers: [rv, viewer], approvers: [ap] } });
  const lists = await call("/signatories");
  assert.deepEqual(lists.reviewers.map((u) => u.id).sort(), [rv, viewer].sort());
  assert.ok(!lists.candidates.some((u) => u.id === viewer), "view-only users are not offered");
  assert.equal((await call("/access", { user: rv })).reviewer, true);
  console.log("PASS: HR maintains the Reviewer and Approver lists; others cannot.");

  /* Upload checks. */
  await post("/uploads/preview", { ...basicFile, phase: "basic" }, 403, rv);
  const unlinked = await post("/uploads/preview", { ...basicFile, phase: "basic" });
  assert.equal(unlinked.blocked, true);
  assert.deepEqual(
    unlinked.problems.filter((p) => p.level === "error").map((p) => p.message),
    ["Choose the Contract Management contract for C25-007.", "Choose the Contract Management contract for C26-100."],
  );
  assert.equal(unlinked.odosContracts.length, 3);
  await post("/uploads/confirm", { ...basicFile, phase: "basic" }, 409);
  const odosLinks = { "C25-007": 11, "C26-100": 12 };
  const preview = await post("/uploads/preview", { ...basicFile, phase: "basic", odosLinks });
  assert.equal(preview.period, "2026-11");
  assert.equal(preview.blocked, false, JSON.stringify(preview.problems));
  assert.deepEqual(preview.contracts.map((c) => [c.contractCode, c.pax]), [["C25-007", 2], ["C26-100", 1]]);
  assert.deepEqual(preview.contracts.map((c) => c.ecsContractNumber), [fullC25, "C26-100"]);
  assert.deepEqual(preview.contracts.map((c) => [c.odosLink.contracts.map((l) => l.odosContractId), c.odosLink.saved]), [[[11], false], [[12], false]]);
  assert.ok(preview.contracts[0].people.every((p) => p.odosContractId === null && p.contractFrom === "only"), "one contract: nothing to pick");
  assert.ok(preview.contracts[0].people.every((p) => p.kind === "new"));
  const bravo = preview.contracts[0].people.find((p) => p.code === "QA002");
  assert.equal(bravo.previousCode, "C25-007", "a worker already on the contract under its full name does not move");
  const badLink = await post("/uploads/preview", { ...basicFile, phase: "basic", odosLinks: { ...odosLinks, "C26-100": 99 } });
  assert.ok(badLink.problems.some((p) => p.level === "error" && /C26-100 no longer exists/.test(p.message)));
  const wrongPhase = await post("/uploads/preview", { ...basicFile, phase: "ot" });
  assert.equal(wrongPhase.blocked, true);
  assert.ok(wrongPhase.problems.some((p) => /basic salary/i.test(p.message)));
  const broken = await post("/uploads/preview", { ...infotech("November- 2026", [["C25-007", "X", [A]]], { breakNett: true }), phase: "basic" });
  assert.ok(broken.problems.some((p) => p.level === "error" && /NettWgs/.test(p.message)));
  const unknownContract = await post("/uploads/preview", { ...infotech("November- 2026", [["C99-999", "NOWHERE", [A]]]), phase: "basic" });
  assert.ok(unknownContract.problems.some((p) => p.level === "error" && /Choose the Contract Management contract for C99-999/.test(p.message)));
  await post("/uploads/confirm", { ...basicFile, phase: "ot", odosLinks }, 409);
  await post("/uploads/preview", { ...basicFile, fileBase64: Buffer.from("not excel").toString("base64"), phase: "basic" }, 400);
  console.log("PASS: The Infotech file is read, phase checked, self checked, matched to the existing ECS contract and linked to an ODOS contract.");

  /* Confirm: one draft per contract; people and contracts registered. */
  const created = (await post("/uploads/confirm", { ...basicFile, phase: "basic", odosLinks }, 201)).submissions;
  assert.equal(created.length, 2);
  assert.match(created[0].reference, /^ECS-2026-\d{4}$/);
  const [basic007, basic100] = created.map((c) => c.id);
  const people = await pool.query("SELECT code, manpower_id FROM ecs_sop_people ORDER BY code");
  assert.deepEqual(people.rows.map((r) => r.code), ["QA001", "QA002", "QA003"]);
  const master = await pool.query("SELECT staff_id, profile->>'contractNumber' AS c FROM ecs_payroll_manpower ORDER BY staff_id");
  assert.deepEqual(master.rows.map((r) => [r.staff_id, r.c]), [["QA001", fullC25], ["QA002", fullC25], ["QA003", "C26-100"]]);
  const contractRows = await pool.query("SELECT number, name FROM ecs_payroll_contracts ORDER BY number");
  assert.deepEqual(contractRows.rows.map((r) => [r.number, r.name]), [[fullC25, fullC25], ["C26-100", "C26-100 QA SUPPORT"]], "no stray C25-007 contract");
  const saved = await pool.query("SELECT contract_code, odos_contract_id FROM ecs_sop_contract_links ORDER BY contract_code");
  assert.deepEqual(saved.rows.map((r) => [r.contract_code, r.odos_contract_id]), [["C25-007", 11], ["C26-100", 12]]);
  const queuedPeople = await pool.query("SELECT count(*)::int AS n FROM odos_sync_outbox WHERE event='external_manpower.upserted'");
  assert.equal(queuedPeople.rows[0].n, 3);
  const again = await post("/uploads/preview", { ...basicFile, phase: "basic" });
  assert.ok(again.problems.some((p) => /already in ECS-2026/.test(p.message)), "a second live submission is a duplicate");
  console.log("PASS: Confirm creates a draft per contract, registers people, and keeps the ECS master list's contracts.");

  /* Access: only the three parties. */
  await detail(basic007, rv, 404);
  await detail(basic007, out, 404);
  assert.equal((await call("/submissions?period=2026-11", { user: out })).submissions.length, 0);

  /* Assign, prepare, submit. */
  await act(basic007, "assign", op, { reviewerId: op, approverId: ap }, 400);
  await act(basic007, "assign", op, { reviewerId: ap, approverId: ap }, 400);
  await act(basic007, "assign", op, { reviewerId: out, approverId: ap }, 400);
  await act(basic007, "submit", op, {}, 409);
  await act(basic007, "assign", op, { reviewerId: rv, approverId: ap });
  await act(basic007, "submit", op, {}, 409); // Prepared By not confirmed yet
  await act(basic007, "confirm_prepared", op);
  await act(basic007, "forward", rv, {}, 409);
  await act(basic007, "submit", op);
  let d = await detail(basic007, rv);
  assert.equal(d.submission.status, "pending_review");
  assert.deepEqual(d.actions, ["forward", "return"]);
  await assert.rejects(
    pool.query("UPDATE ecs_sop_versions SET total_pax = 99 WHERE submission_id = $1", [basic007]),
    /cannot be changed/,
  );
  await assert.rejects(pool.query("DELETE FROM ecs_sop_events"), /cannot be changed/);
  await assert.rejects(pool.query("DELETE FROM ecs_sop_submissions WHERE id = $1", [basic007]), /draft can be deleted/);
  console.log("PASS: Signatories must be authorised and distinct; Prepared By before submit; submitted versions are frozen.");

  /* Reviewer returns with mandatory comments; resubmission is a new version. */
  await act(basic007, "return", rv, { comment: "" }, 400);
  await act(basic007, "return", rv, { comment: "Check QA002 deduction" });
  d = await detail(basic007, op);
  assert.equal(d.submission.status, "returned");
  assert.ok(d.actions.includes("resubmit") && d.actions.includes("replace"));
  await act(basic007, "resubmit", op);
  d = await detail(basic007, op);
  assert.equal(d.submission.currentVersion, 2);
  assert.equal(d.versions.length, 2);
  await act(basic007, "forward", rv, { comment: "Checked against Infotech" });
  d = await detail(basic007, ap);
  assert.equal(d.submission.status, "pending_approval");
  assert.equal(d.signers[1].name, "Reviewer QA");
  assert.ok(d.signers[1].at);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM ecs_sop_worker_months")).rows[0].n, 0, "no OT yet: nothing for CM");
  console.log("PASS: Reject & Return needs comments, keeps the open process, and resubmission adds a version.");

  /* Replace file on a draft: C26-100. */
  const repl = await detail(basic100, op);
  const replacement = infotech("November- 2026", [["C26-100", "QA SUPPORT", [["QA003", "CHARLIE TESTER", 3100, 0, 0, 341, 14.75, 5.9, 0]]]]);
  const replPreview = await post("/uploads/preview", { ...replacement, phase: "basic", replaceId: basic100 });
  assert.equal(replPreview.blocked, false, JSON.stringify(replPreview.problems));
  await post(`/submissions/${basic100}/replace`, { ...replacement, phase: "basic", lockVersion: repl.submission.lockVersion });
  d = await detail(basic100, op);
  assert.equal(d.current.lines[0].figures.totSal, 310000);
  assert.equal(d.submission.currentVersion, 1, "a draft's unsubmitted version is replaced in place");

  /* OT: one worker now, the other late. */
  const otA = (await post("/uploads/confirm", { ...otOnlyA, phase: "ot" }, 201)).submissions[0].id;
  for (const [action, user, extra] of [
    ["assign", op, { reviewerId: rv, approverId: ap }],
    ["confirm_prepared", op],
    ["submit", op],
    ["forward", rv],
  ])
    await act(otA, action, user, extra);
  let months = await pool.query("SELECT * FROM ecs_sop_worker_months");
  assert.equal(months.rows.length, 1, "only QA001 has Basic and OT past the Reviewer");
  const month = months.rows[0];
  assert.equal(month.status, "reviewed");
  assert.equal(month.figures.totSal, 440000);
  assert.equal(month.figures.otAmt, 35050);
  assert.equal(month.figures.epfEmp, 3850, "contributions are added up");
  assert.equal(month.figures.ded, 48400);
  const dupOt = await post("/uploads/preview", { ...otOnlyA, phase: "ot" });
  assert.ok(dupOt.problems.some((p) => /already in/.test(p.message)));
  const otB = (await post("/uploads/confirm", { ...otLateB, phase: "ot" }, 201)).submissions[0].id;
  for (const [action, user, extra] of [
    ["assign", op, { reviewerId: rv, approverId: ap }],
    ["confirm_prepared", op],
    ["submit", op],
    ["forward", rv],
  ])
    await act(otB, action, user, extra);
  months = await pool.query("SELECT code, status FROM ecs_sop_worker_months ORDER BY code");
  assert.deepEqual(months.rows.map((r) => r.code), ["QA001", "QA002"], "late OT at RM 0 completes QA002");
  console.log("PASS: A worker's month goes to CM only once Basic and OT have both passed the Reviewer, added together.");

  /* Approve: tags move to Approved; signed PDF locked. */
  await act(basic007, "approve", rv, {}, 409);
  await act(basic007, "approve", ap, { comment: "OK" });
  assert.equal((await pool.query("SELECT status FROM ecs_sop_worker_months WHERE code='QA001'")).rows[0].status, "reviewed");
  await act(otA, "approve", ap);
  assert.equal((await pool.query("SELECT status FROM ecs_sop_worker_months WHERE code='QA001'")).rows[0].status, "approved");
  const pdf = await call(`/submissions/${basic007}/pdf`, { user: ap, raw: true });
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  await assert.rejects(pool.query("UPDATE ecs_sop_final_pdfs SET content = 'x'"), /cannot be changed/);
  const source = await call(`/submissions/${basic007}/source?version=1`, { user: rv, raw: true });
  assert.equal(Buffer.from(await source.arrayBuffer()).subarray(0, 2).toString(), "PK");
  await call(`/submissions/${basic007}/pdf`, { user: out, raw: true, status: 404 });
  const log = await call(`/submissions/${basic007}/access-log`, { user: op });
  assert.ok(["open", "pdf", "source"].every((a) => log.entries.some((e) => e.action === a)));
  console.log("PASS: Approval locks the signed PDF; viewing and downloads are restricted and logged.");

  /* Reject closes the cycle; linked resubmission. */
  for (const [action, user, extra] of [
    ["assign", op, { reviewerId: rv, approverId: ap }],
    ["confirm_prepared", op],
    ["submit", op],
    ["forward", rv],
  ])
    await act(basic100, action, user, extra);
  await act(basic100, "reject", ap, { comment: "" }, 400);
  await act(basic100, "reject", ap, { comment: "Wrong month for QA003" });
  d = await detail(basic100, op);
  assert.equal(d.submission.status, "rejected");
  assert.deepEqual(d.actions, ["resubmit_linked"]);
  const linked = await act(basic100, "resubmit_linked", op);
  const linkedDetail = await detail(linked.id, op);
  assert.equal(linkedDetail.submission.linkedFrom.id, basic100);
  assert.equal(linkedDetail.submission.status, "draft");
  await act(basic100, "resubmit_linked", op, {}, 409);
  console.log("PASS: Approver rejection needs a reason, closes the cycle, and allows one linked resubmission.");

  /* Monthly grid and the ODOS feed. */
  const grid = await call("/months?period=2026-11");
  const qa1 = grid.rows.find((r) => r.code === "QA001");
  assert.equal(qa1.basic.status, "approved");
  assert.equal(qa1.ot.status, "approved");
  assert.equal(qa1.cm.status, "approved");
  assert.equal(grid.rows.find((r) => r.code === "QA003").cm, null);
  await call("/months?period=2026-11", { user: rv, status: 403 });
  // Delivery is a background sweep (every 30 s, or a throttled kick).
  for (let i = 0; i < 200 && !received.some((e) => e.event === "ecs_payroll_month.upserted" && e.record.status === "approved"); i++)
    await new Promise((r) => setTimeout(r, 250));
  if (!received.some((e) => e.event === "ecs_payroll_month.upserted"))
    console.error((await pool.query("SELECT id, event, attempts, last_error, delivered_at FROM odos_sync_outbox ORDER BY id")).rows, received.map((e) => e.event));
  const sent = received.filter((e) => e.event === "ecs_payroll_month.upserted");
  const last = sent.filter((e) => e.record.code === "QA001").at(-1);
  assert.equal(last.record.status, "approved");
  assert.equal(last.record.contractCode, "C25-007");
  assert.equal(last.record.odosContractId, 11);
  assert.equal(last.record.odosCtrNumber, "PCG2/2026/PCMSB/MAINT/TP-NI/1012");
  assert.equal(last.record.figures.totSal, "4400.00");
  assert.equal(last.record.figures.otAmt, "350.50");
  assert.equal(last.record.year, 2026);
  assert.equal(last.record.month, 11);
  assert.ok(Number.isInteger(last.record.seq));
  const snap = await fetch(origin + "/api/integrations/odos/v1/ecs-payroll-months", {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const snapBody = await snap.json();
  assert.equal(snapBody.records.length, 2);
  assert.equal((await fetch(origin + "/api/integrations/odos/v1/ecs-payroll-months")).status, 401);
  assert.ok(snapBody.records.every((r) => r.odosContractId === 11));
  console.log("PASS: ODOS receives each worker month with its tag and linked contract, by push and by pull.");

  /* Contract links: listed, changed by HR, and months already sent move with them. */
  const linkList = await call("/contract-links");
  assert.deepEqual(
    linkList.contracts.filter((r) => r.linked.length).map((r) => [r.contractCode, r.name, r.linked.map((l) => l.odosContractId)]),
    [["C25-007", fullC25, [11]], ["C26-100", "C26-100 QA SUPPORT", [12]]],
  );
  await call("/contract-links", { method: "PUT", body: { contractCode: "C25-007", odosContractId: 13 }, user: rv, status: 403 });
  await call("/contract-links", { method: "PUT", body: { contractCode: "C25-007", odosContractId: 99 }, status: 400 });
  assert.equal((await call("/contract-links", { method: "PUT", body: { contractCode: "C25-007", odosContractId: 13 } })).changed, true);
  for (let i = 0; i < 200 && !received.some((e) => e.event === "ecs_payroll_month.upserted" && e.record.odosContractId === 13); i++)
    await new Promise((r) => setTimeout(r, 250));
  const moved = received.filter((e) => e.event === "ecs_payroll_month.upserted" && e.record.odosContractId === 13);
  assert.deepEqual(moved.map((e) => e.record.code).sort(), ["QA001", "QA002"]);
  const audit = await pool.query("SELECT count(*)::int AS n FROM ecs_payroll_audit WHERE action='link ECS contract to Contract Management'");
  assert.equal(audit.rows[0].n, 3);
  console.log("PASS: HR changes a contract link; months already sent move to the new ODOS contract; every change is audited.");

  /* The tracker's summary ticks follow the SOP. */
  const inbox = await call("/inbox", { user: ap });
  assert.equal(inbox.toApprove, 1);
  console.log("PASS: Inbox counts.");

  /* One ECS contract code, several CM contracts: one worker, one contract. */
  const sentFor = (code, period, id) =>
    received.some((e) => e.event === "ecs_payroll_month.upserted" && e.record.code === code && e.record.period === period && e.record.odosContractId === id);
  const waitFor = async (check) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 250));
    assert.ok(check(), "ODOS received the expected record");
  };
  await call("/contract-links", { method: "PUT", body: { contractCode: "C25-007", odosContractIds: [11, 99] }, status: 400 });
  assert.equal((await call("/contract-links", { method: "PUT", body: { contractCode: "C25-007", odosContractIds: [11, 13] } })).changed, true);
  // November months had no pick of their own (one contract then): they follow the new main contract.
  await waitFor(() => sentFor("QA001", "2026-11", 11) && received.filter((e) => e.record?.code === "QA002" && e.record.period === "2026-11").at(-1)?.record.odosContractId === 11);
  const twoLinks = (await call("/contract-links")).contracts.find((r) => r.contractCode === "C25-007");
  assert.deepEqual(twoLinks.linked.map((l) => l.odosContractId), [11, 13]);

  const decBasic = infotech("December- 2026", [["C25-007", "PDB HSE TECHNICIAN OPERATION SUPPORT", [A, B]]]);
  const decOt = infotech("December- 2026", [
    ["C25-007", "PDB HSE TECHNICIAN OPERATION SUPPORT", [["QA001", "ALPHA TESTER", 0, 100, 0, 11, 0, 0, 0], ["QA002", "BRAVO TESTER", 0, 0, 0, 0, 0, 0, 0]]],
  ]);
  const unpicked = await post("/uploads/preview", { ...decBasic, phase: "basic" });
  assert.equal(unpicked.blocked, true);
  assert.deepEqual(
    unpicked.problems.filter((p) => p.level === "error").map((p) => p.message),
    ["Choose the Contract Management contract for QA001 ALPHA TESTER.", "Choose the Contract Management contract for QA002 BRAVO TESTER."],
  );
  const notLinked = await post("/uploads/preview", { ...decBasic, phase: "basic", workerContracts: { QA001: 12, QA002: 13 } });
  assert.ok(notLinked.problems.some((p) => p.level === "error" && /chosen for QA001 ALPHA TESTER is not linked to C25-007/.test(p.message)));
  const picks = { QA001: 11, QA002: 13 };
  const picked = await post("/uploads/preview", { ...decBasic, phase: "basic", workerContracts: picks });
  assert.equal(picked.blocked, false, JSON.stringify(picked.problems));
  assert.equal(picked.contracts.length, 1, "still one combined submission for C25-007");
  assert.deepEqual(picked.contracts[0].people.map((p) => [p.code, p.odosContractId, p.contractFrom]), [["QA001", 11, "chosen"], ["QA002", 13, "chosen"]]);
  const decBasicId = (await post("/uploads/confirm", { ...decBasic, phase: "basic", workerContracts: picks }, 201)).submissions[0].id;
  d = await detail(decBasicId, op);
  assert.deepEqual(d.current.lines.map((l) => [l.code, l.odosContractId]), [["QA001", 11], ["QA002", 13]]);
  // OT of the same month: prefilled from Basic; a different pick is a warning, not an error.
  const otPrefilled = await post("/uploads/preview", { ...decOt, phase: "ot" });
  assert.equal(otPrefilled.blocked, false, JSON.stringify(otPrefilled.problems));
  assert.deepEqual(otPrefilled.contracts[0].people.map((p) => [p.odosContractId, p.contractFrom]), [[11, "otherPhase"], [13, "otherPhase"]]);
  const otDiffers = await post("/uploads/preview", { ...decOt, phase: "ot", workerContracts: { QA002: 11 } });
  assert.ok(otDiffers.problems.some((p) => p.level === "warning" && /QA002 BRAVO TESTER goes to PCG2\/2026\/PCMSB\/MAINT\/TP-NI\/1012 here but to CTR-00024344_TP-NI 1004/.test(p.message)));
  assert.equal(otDiffers.blocked, false);
  const decOtId = (await post("/uploads/confirm", { ...decOt, phase: "ot" }, 201)).submissions[0].id;
  for (const sub of [decBasicId, decOtId])
    for (const [action, user, extra] of [
      ["assign", op, { reviewerId: rv, approverId: ap }],
      ["confirm_prepared", op],
      ["submit", op],
      ["forward", rv],
    ])
      await act(sub, action, user, extra);
  const decMonths = await pool.query("SELECT code, odos_contract_id FROM ecs_sop_worker_months WHERE period='2026-12' ORDER BY code");
  assert.deepEqual(decMonths.rows.map((r) => [r.code, r.odos_contract_id]), [["QA001", 11], ["QA002", 13]]);
  await waitFor(() => sentFor("QA001", "2026-12", 11) && sentFor("QA002", "2026-12", 13));
  const decSnap = await (await fetch(origin + "/api/integrations/odos/v1/ecs-payroll-months", { headers: { Authorization: `Bearer ${secret}` } })).json();
  assert.deepEqual(
    decSnap.records.filter((r) => r.period === "2026-12").map((r) => [r.code, r.odosContractId]).sort(),
    [["QA001", 11], ["QA002", 13]],
  );
  // January: each worker's contract is prefilled from last month.
  const janBasic = infotech("January- 2027", [["C25-007", "PDB HSE TECHNICIAN OPERATION SUPPORT", [A, B]]]);
  const jan = await post("/uploads/preview", { ...janBasic, phase: "basic" });
  assert.equal(jan.blocked, false, JSON.stringify(jan.problems));
  assert.deepEqual(jan.contracts[0].people.map((p) => [p.odosContractId, p.contractFrom]), [[11, "lastMonth"], [13, "lastMonth"]]);
  // Removing a contract moves its workers' months to the main one.
  assert.equal((await call("/contract-links", { method: "PUT", body: { contractCode: "C25-007", odosContractIds: [11] } })).changed, true);
  await waitFor(() => received.filter((e) => e.record?.code === "QA002" && e.record.period === "2026-12").at(-1)?.record.odosContractId === 11);
  const janOne = await post("/uploads/preview", { ...janBasic, phase: "basic" });
  assert.equal(janOne.blocked, false, "back to one contract: nothing to pick");
  console.log("PASS: One ECS contract can feed several CM contracts; each worker is picked once, prefilled from the other phase and last month, and moves when links change.");
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  odos.close();
  await pool.end();
  await test.close();
}
