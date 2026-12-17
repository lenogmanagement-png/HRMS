import { manager, changeStamp, compile } from "./assets";
import { randomUUID } from "node:crypto";
import { z } from "zod/v4";
import {
  costingKey,
  permitted,
  type Batch,
  type Summary,
} from "../../lib/fteIcsPolicy";
import { Denied, summary } from "../access";
import { notification } from "./mail";
import { capture, Invalid } from "./pdf";
import {
  readFileBytes,
  audit,
  batchFor,
  directory,
  notify,
  persist,
  records,
  render,
  storeSource,
  type Ctx,
  type Cycle,
  type Row,
} from "./store";

const positive = z.number().int().positive();
export const command = z.strictObject({
  action: z.enum([
    "stamp",
    "package",
    "dashboard",
    "create",
    "upload",
    "save",
    "confirm",
    "prepare",
    "submit",
    "forward",
    "return",
    "correct",
    "sign",
    "approve",
    "reject",
    "restart",
    "preview",
    "download",
    "audit",
  ]),
  company: z.enum(["Lenog Sdn Bhd", "Lenog Plant Services"]),
  pax: positive.max(9999999).optional(),
  filename: z.string().max(255).optional(),
  x: z.number().int().min(1).max(18).optional(),
  y: z.number().int().min(0).max(2).optional(),
  size: positive.max(12).optional(),
  image: z.string().max(350000).optional(),
  remove: z.boolean().optional(),
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  id: z.uuid().optional(),
  version: positive.optional(),
  revision: positive.optional(),
  department: positive.optional(),
  reviewer: positive.optional(),
  approver: positive.optional(),
  roster: z.array(positive).min(1).max(500).optional(),
  amount: z
    .string()
    .regex(/^\d{1,10}(\.\d{1,2})?$/)
    .optional(),
  verified: z.boolean().optional(),
  sourceDepartment: z.string().trim().min(1).max(250).optional(),
  sourceMonth: z.string().optional(),
  reason: z.string().trim().max(2000).optional(),
  kind: z.enum(["source", "summary"]).optional(),
  cycle: z.uuid().optional(),
});
export type Command = z.infer<typeof command>;
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Invalid(message);
}
function allow(condition: unknown): asserts condition {
  if (!condition) throw new Denied();
}
const mark = (ctx: Ctx, s: Summary) => ({
  userId: ctx.g.userId,
  version: s.version,
  at: new Date(),
});
function amount(value: string) {
  const [whole, part = ""] = value.split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0"));
}
function isVisible(ctx: Ctx, r: Row, b?: Batch) {
  return permitted(ctx.g, "view", r.s, r.current ? b : undefined);
}
async function pendingReviews({ db, g }: Ctx, company: string) {
  if (!g.hod) return [];
  const { rows } = await db.query<Pick<Row, "d"> & { state: unknown }>(
    `SELECT s.state, f.details AS d FROM fte_private.forms f
     JOIN fte_private.summaries s USING (id, version)
     JOIN fte_private.cycles c ON c.id=f.cycle_id
     WHERE f.current_version AND c.company=$3 AND c.status='open' AND f.department=ANY($1::int[])
       AND s.state->>'status'='submitted' AND s.state->>'reviewerId'=$2
     ORDER BY c.month, f.details->>'submittedAt', f.department`,
    [g.departmentIds, String(g.userId), company],
  );
  return rows.flatMap(({ state, d }) => {
    const s = summary.parse(state);
    if (!permitted(g, "view", s)) return [];
    return [
      {
        id: s.id,
        month: s.month,
        department: d.department,
        cents: d.cents,
        initiator: d.initiator,
        submittedAt: d.submittedAt,
        status: s.status,
      },
    ];
  });
}

async function dashboard(ctx: Ctx, month: string, company: string) {
  const { db, g } = ctx;
  const { rows: cycles } = await db.query<Cycle>(
    "SELECT * FROM fte_private.cycles WHERE month=$1 AND company=$2 ORDER BY created_at DESC",
    [month, company],
  );
  const choices = g.initiator && g.mode === "edit" ? await directory(db) : null;
  const result = [];
  for (const c of cycles) {
    const all = await records(db, c.id);
    const batch = batchFor(c, all);
    const owner = c.owner_id === g.userId && g.initiator;
    const chief = batch && permitted(g, "view", undefined, batch);
    const visible = all.filter((r) => isVisible(ctx, r, batch));
    if (!owner && !chief && !visible.length) continue;
    const items = visible.map(({ s, d, current, rev }) => ({
      id: s.id,
      version: s.version,
      revision: rev,
      current,
      departmentId: s.departmentId,
      reviewerId: s.reviewerId,
      resubmission: !!s.returnedFrom,
      status: s.status,
      preparedAt: s.prepared?.at,
      reviewedAt: s.reviewed?.at,
      signedAt: s.signed?.at,
      confirmed: s.validated,
      ...d,
      // Only the preparer sees source metadata.
      ...(!owner && {
        stampId: undefined,
        filename: undefined,
        extractedPax: undefined,
        extractedDepartment: undefined,
        extractedMonth: undefined,
        warnings: undefined,
        suggestion: undefined,
      }),
    }));
    result.push({
      id: c.id,
      previous: c.previous,
      previousBatch: cycles.find((x) => x.id === c.previous)?.batch,
      status: c.status,
      batch: c.batch,
      owner,
      chief: !!chief,
      reason: c.reason,
      decidedAt: c.decided_at,
      roster:
        owner || chief
          ? c.roster
          : visible.filter((r) => r.current).map((r) => r.s.departmentId),
      approver: c.approver,
      items,
    });
  }
  const visibleCycles = result;
  const { rows: notices } = await db.query(
    `SELECT t.company,t.reference,t.department,n.event,n.created_at,c.month,n.summary_id,n.cycle_id,q.sent_at,q.due
     FROM fte_private.notices n JOIN fte_private.cycles c ON c.id=n.cycle_id
     JOIN fte_private.notification_targets t ON t.id=n.id LEFT JOIN fte_private.mail_queue q ON q.notice=n.id
     WHERE n.recipient=$1 AND c.month=$2 AND c.company=$3 ORDER BY n.id DESC LIMIT 100`,
    [g.userId, month, company],
  );
  const { rows: costing } = g.initiator
    ? await db.query(
        `SELECT h.department, h.cents::text, h.batch FROM fte_private.hroc_monthly_costing h JOIN fte_private.cycles c ON h.batch=c.batch WHERE c.owner_id=$1 AND c.month=$2 AND c.company=$3`,
        [g.userId, month, company],
      )
    : { rows: [] };
  return {
    month,
    cycles: result,
    company,
    position: g.position,
    manager: manager(ctx),
    stamped: !!(
      await db.query(
        "SELECT current_id FROM fte_private.stamp_master WHERE company=$1",
        [company],
      )
    ).rows[0].current_id,
    inbox: await pendingReviews(ctx, company),
    role: ctx.who.scope.role,
    mode: g.mode,
    actor: g.name,
    departments: choices?.departments ?? [],
    people:
      choices?.people
        .filter((p) => p.userId !== g.userId)
        .map((p) => ({
          id: p.userId,
          name: p.name,
          departmentIds: p.hod ? p.departmentIds : [],
          ceo: p.ceo,
        })) ?? [],
    notices: notices
      .filter((n) =>
        visibleCycles.some(
          (c) =>
            c.id === n.cycle_id &&
            (!n.summary_id || c.items.some((i) => i.id === n.summary_id)),
        ),
      )
      .slice(0, 12)
      .map(({ sent_at, due, ...notice }) =>
        process.env.FTE_TEST_CLUSTER === "disposable"
          ? {
              ...notice,
              email: sent_at
                ? { ...notification(notice.event, notice), at: sent_at }
                : null,
              queued: !!due,
            }
          : notice,
      ),
    costing,
  };
}

async function create(ctx: Ctx, input: Command, c?: Cycle) {
  const { g, db } = ctx;
  allow(permitted(g, "create"));
  const { people, departments } = await directory(db);
  const dep = departments.find((x) => x.id === input.department);
  check(dep, "Select an active department.");
  const eligible = people.filter(
    (x) =>
      x.userId !== (c?.approver ?? input.approver) &&
      x.hod &&
      x.departmentIds.includes(dep.id) &&
      x.userId !== g.userId,
  );
  const reviewer =
    input.reviewer === undefined && eligible.length === 1
      ? eligible[0]
      : eligible.find((x) => x.userId === input.reviewer);
  check(reviewer, "Select the assigned HOD.");
  const approver = people.find(
    (x) =>
      x.userId === (c?.approver ?? input.approver) &&
      x.ceo &&
      x.userId !== g.userId &&
      x.userId !== reviewer.userId,
  );
  check(approver, "Select an independent CEO approver.");
  if (!c) {
    const roster = input.roster;
    check(
      roster &&
        new Set(roster).size === roster.length &&
        roster.includes(dep.id) &&
        roster.every((id) => departments.some((d) => d.id === id)),
      "Confirm the expected departments.",
    );
    const result = await db.query<Cycle>(
      `INSERT INTO fte_private.cycles(id,month,roster,approver,owner_id,status,company) VALUES($1,$2,$3,$4,$5,'open',$6) RETURNING *`,
      [
        randomUUID(),
        input.month,
        roster,
        approver.userId,
        g.userId,
        input.company,
      ],
    );
    c = result.rows[0];
  }
  allow(c.owner_id === g.userId);
  check(
    c.status === "open" && c.roster.includes(dep.id),
    "This payroll month is closed or the department is outside its roster.",
  );
  check(
    !(await records(db, c.id)).some((r) => r.s.departmentId === dep.id),
    "A submission already exists for this department and month.",
  );
  const r: Row = {
    current: true,
    rev: 1,
    s: {
      id: randomUUID(),
      month: c.month,
      departmentId: dep.id,
      initiatorId: g.userId,
      reviewerId: reviewer.userId,
      version: 1,
      sourceFileId: randomUUID(),
      pdfId: randomUUID(),
      validated: false,
      prepared: null,
      reviewed: null,
      signed: null,
      status: "draft",
    },
    d: {
      company: input.company,
      position: g.position || undefined,
      initiator: g.name,
      reviewer: reviewer.name,
      department: dep.name,
      approver: approver.name,
      cents: null,
      suggestion: null,
      uploaded: false,
    },
  };
  await persist(db, c, r);
  await audit(ctx, "create", r);
  return { id: r.s.id };
}

export async function execute(
  ctx: Ctx,
  input: Command,
  pdf?: Buffer,
  redeeming = false,
) {
  const { db, g } = ctx;
  const { action, month } = input;
  if (action === "dashboard") return dashboard(ctx, month, input.company);
  if (action === "stamp") return changeStamp(ctx, input);
  const reading = ["preview", "download", "audit", "package"].includes(action);
  if (!reading) allow(g.mode === "edit");
  await db.query("SELECT pg_advisory_xact_lock(918231,hashtext($1))", [
    input.company + month,
  ]);
  const {
    rows: [c],
  } = await db.query<Cycle>(
    `SELECT * FROM fte_private.cycles WHERE month=$1 AND company=$3 AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
    [month, action === "create" ? null : (input.cycle ?? null), input.company],
  );
  if (action === "create") return create(ctx, input, c);
  allow(c && c.id === input.cycle);
  const all = await records(db, c.id);
  const current = all.filter((r) => r.current);
  const b = batchFor(c, all);

  if (action === "package") {
    allow(
      input.kind === "summary" &&
        b &&
        (permitted(g, "view", undefined, b) ||
          (g.initiator && c.owner_id === g.userId)) &&
        current.every((r) => permitted(g, "preview", r.s, b)),
    );
    if (!redeeming) await audit(ctx, "ticket.package", current[0], "summary");
    return { file: current[0], packageCycle: c };
  }
  if (action === "restart" || action === "approve" || action === "reject") {
    allow(b && permitted(g, action, undefined, b, input.reason));
    if (action === "restart") {
      const id = randomUUID();
      await db.query(
        "INSERT INTO fte_private.cycles(id,previous,month,roster,approver,owner_id,status,company) VALUES ($1,$2,$3,$4,$5,$6,'open',$7)",
        [id, c.id, month, c.roster, c.approver, g.userId, c.company],
      );
      await audit(ctx, "restart", current[0]);
      return { id };
    }
    const approving = action === "approve";
    const at = (c.decided_at = new Date());
    b.status = c.status = approving ? "approved" : "rejected";
    await db.query("UPDATE fte_private.batches SET status=$2 WHERE id=$1", [
      b.id,
      b.status,
    ]);
    await db.query(
      "UPDATE fte_private.cycles SET status=$2,reason=$3,decided_at=$4 WHERE id=$1",
      [c.id, c.status, approving ? null : input.reason, at],
    );
    for (const item of current) {
      item.s.status = b.status;
      if (approving) {
        // Verify the signed archive before posting a single cent.
        (await readFileBytes(ctx, item, "summary")).fill(0);
        item.s.archivedAt = at;
      }
      await render(ctx, c, item, b.status);
      await audit(ctx, action, item);
    }
    await compile(ctx, c, current);
    if (approving)
      for (const { s, d } of current) {
        allow(costingKey(b, s) && d.cents !== null);
        await db.query(
          "INSERT INTO fte_private.costing(month,department,cents,batch,summary_id,version,company) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [month, s.departmentId, d.cents, b.id, s.id, s.version, c.company],
        );
      }
    await notify(
      db,
      c,
      [c.owner_id, ...current.map((x) => x.s.reviewerId)],
      approving ? "Batch approved" : "Batch rejected / closed",
    );
    return { id: c.id };
  }
  const r = all.find(
    (x) => x.s.id === input.id && x.s.version === input.version,
  );
  allow(r && isVisible(ctx, r, b));
  const { s, d } = r;
  check(
    input.revision === r.rev,
    "This submission changed. Refresh and try again.",
  );
  if (reading) {
    allow(
      input.kind &&
        permitted(
          g,
          action as "preview" | "download" | "audit",
          s,
          r.current ? b : undefined,
        ),
    );
    if (input.kind === "source")
      allow(
        g.initiator &&
          s.initiatorId === g.userId &&
          action === "preview" &&
          d.uploaded,
      );
    if (!redeeming)
      await audit(
        ctx,
        action === "audit" ? action : "ticket." + action,
        r,
        input.kind,
      );
    if (action === "audit") {
      const { rows } = await db.query(
        "SELECT event,actor_id,occurred_at FROM fte_private.audit WHERE summary_id=$1 AND version=$2 ORDER BY id",
        [s.id, s.version],
      );
      return { events: rows };
    }
    return { file: r };
  }
  allow(r.current);

  async function requirePreview(kind: string) {
    const receipt = await db.query(
      "SELECT 1 FROM fte_private.audit WHERE event='preview' AND kind=$1 AND actor_id=$2 AND summary_id=$3 AND version=$4 AND fingerprint=$5",
      [kind, g.userId, s.id, s.version, ctx.who.fingerprint],
    );
    check(
      receipt.rowCount,
      "Open the " + kind + " PDF for this version first.",
    );
  }
  if (action === "correct") {
    allow(!b && permitted(g, action, s));
    const original = await readFileBytes(ctx, r, "source");
    try {
      await nextVersion(ctx, c, r, true);
      await storeSource(ctx, r, original);
      d.uploaded = true;
      await render(ctx, c, r, "correct");
    } finally {
      original.fill(0);
    }
    await audit(ctx, action, r);
    return { id: s.id };
  }
  if (action === "forward" || action === "return") {
    allow(!b && permitted(g, action, s, b, input.reason));
    if (action === "return") {
      s.status = "returned";
      d.comment = input.reason;
      await persist(db, c, r);
      await notify(db, c, [s.initiatorId], "Returned for correction", r);
    } else {
      check(
        d.stampId && d.pax,
        "This older submission lacks a company stamp or manpower. Return it for verification.",
      );
      await requirePreview("summary");
      s.status = "reviewed";
      s.reviewed = mark(ctx, s);
      d.reviewer = g.name;
      await render(ctx, c, r, "reviewed");
      await notify(db, c, [s.initiatorId], "HOD reviewed", r);
      if (
        c.roster.length === current.length &&
        c.roster.every((id) =>
          current.some(
            (x) => x.s.departmentId === id && x.s.status === "reviewed",
          ),
        )
      ) {
        c.batch = randomUUID();
        c.status = "pending";
        await db.query(
          "INSERT INTO fte_private.batches(id,month,status,approver_id,departments) VALUES ($1,$2,'pending',$3,$4)",
          [c.batch, c.month, c.approver, c.roster],
        );
        await db.query(
          "UPDATE fte_private.cycles SET batch=$2,status='pending' WHERE id=$1",
          [c.id, c.batch],
        );
        for (const item of current) await persist(db, c, item);
        await compile(ctx, c, current);
        await notify(db, c, [c.owner_id], "All HOD reviews complete");
        await notify(db, c, [c.approver], "Pending CEO approval");
        await audit(ctx, "batch.created", r);
      }
    }
    await audit(ctx, action, r);
    return { id: s.id };
  }

  if (action === "sign") {
    allow(b && permitted(g, action, s, b));
    await requirePreview("summary");
    s.signed = mark(ctx, s);
    d.approver = g.name;
    await render(ctx, c, r, "signed");
    await audit(ctx, "sign", r);
    return { id: s.id };
  }
  allow(c.status === "open" && permitted(g, "edit", s));
  if (action === "upload") {
    check(pdf?.length, "Upload a PDF.");
    const extracted = await capture(pdf);
    const suggestion = extracted.cents;
    const warnings = [];
    if (!extracted.department)
      warnings.push("Department missing or ambiguous.");
    else if (extracted.department.toLowerCase() !== d.department.toLowerCase())
      warnings.push("Department differs from selection.");
    if (!extracted.month) warnings.push("Payroll month missing or ambiguous.");
    else if (extracted.month !== month)
      warnings.push("Payroll month differs from selection.");
    if (suggestion === null)
      warnings.push("No unique nett wages total. Enter the verified amount.");
    if (d.uploaded) await nextVersion(ctx, c, r, false);
    d.uploaded = true;
    d.filename = input.filename || "Infotech.pdf";
    d.pax = d.extractedPax = extracted.pax;
    if (!extracted.pax)
      warnings.push("Missing or ambiguous manpower. Enter verified pax.");
    if (extracted.scanned)
      warnings.push("Scanned report. Verify all fields against the original.");
    d.extractedDepartment = extracted.department;
    d.extractedMonth = extracted.month;
    d.warnings = warnings;
    d.suggestion = suggestion;
    d.cents = suggestion;
    s.validated = false;
    s.prepared = null;
    await storeSource(ctx, r, pdf);
    await render(ctx, c, r, "draft");
  } else if (action === "save" || action === "confirm") {
    if (input.reviewer !== undefined && input.reviewer !== s.reviewerId) {
      const reviewer = (await directory(db)).people.find(
        (p) =>
          p.userId === input.reviewer &&
          p.hod &&
          p.departmentIds.includes(s.departmentId) &&
          p.userId !== g.userId &&
          p.userId !== c.approver,
      );
      check(reviewer, "Select an eligible HOD for this department.");
      s.reviewerId = reviewer.userId;
      d.reviewer = reviewer.name;
      if (s.returnedFrom) s.returnedFrom.reassignedTo = reviewer.userId;
      await audit(ctx, "reassign", r);
    }
    if (input.pax) d.pax = input.pax;
    if (input.amount !== undefined) d.cents = amount(input.amount);
    s.prepared = null;
    s.validated = false;
    if (action === "confirm") {
      check(
        d.uploaded && d.pax && input.amount !== undefined && d.cents !== null,
        "Verify the source, manpower and total before confirming.",
      );
      await requirePreview("source");
      check(
        input.verified,
        "Confirm the department, month and wages against the source.",
      );
      check(
        input.sourceDepartment?.toLowerCase() === d.department.toLowerCase() &&
          input.sourceMonth === month,
        "The verified department and month must match this draft. Replace the file if it belongs to another submission.",
      );
      if (
        d.warnings?.length ||
        d.pax !== d.extractedPax ||
        d.cents !== d.suggestion
      ) {
        check(
          input.reason?.trim(),
          "Explain how the missing or inconsistent values were verified.",
        );
        await db.query(
          "INSERT INTO fte_private.verifications(summary_id,version,actor,reason) VALUES ($1,$2,$3,$4)",
          [s.id, s.version, g.userId, input.reason],
        );
      }
      s.validated = true;
      allow(permitted(g, "confirm", s));
    }
    await render(ctx, c, r, action);
  } else if (action === "prepare" || action === "submit") {
    if (!s.prepared && s.validated) {
      check(
        d.pax && g.position,
        "Verify manpower and configure the initiator position before signing.",
      );
      d.company = c.company;
      d.position = g.position;
      d.stampId = (
        await db.query(
          "SELECT current_id FROM fte_private.stamp_master WHERE company=$1 FOR SHARE",
          [c.company],
        )
      ).rows[0].current_id;
      check(
        d.stampId,
        "An authorised stamp manager must upload the company stamp before signing.",
      );
      check(s.validated && d.uploaded && !s.prepared, "Confirm details first.");
      s.prepared = mark(ctx, s);
      d.initiator = g.name;
      if (action === "prepare") await render(ctx, c, r, "prepared");
      else await audit(ctx, "prepare", r);
    } else if (action === "prepare")
      throw new Invalid("Confirm details first.");
    if (action === "submit") {
      allow(permitted(g, s.returnedFrom ? "resubmit" : "submit", s));
      const { people } = await directory(db);
      check(
        people.some(
          (p) =>
            p.userId === s.reviewerId &&
            p.hod &&
            p.departmentIds.includes(s.departmentId),
        ) && people.some((p) => p.userId === c.approver && p.ceo),
        "HOD or CEO eligibility changed.",
      );
      check(
        d.stampId && d.pax && d.uploaded && d.cents !== null,
        "Source and wages required.",
      );
      s.status = "submitted";
      d.submittedAt = new Date().toISOString();
      await render(ctx, c, r, "submitted");
      await notify(
        db,
        c,
        [s.reviewerId],
        s.returnedFrom
          ? "Corrected submission pending HOD review"
          : "Pending HOD review",
        r,
      );
    }
  } else throw new Denied();
  await audit(
    ctx,
    action === "submit" && s.returnedFrom ? "resubmit" : action,
    r,
  );
  return { id: s.id };
}

async function nextVersion(ctx: Ctx, c: Cycle, r: Row, correction: boolean) {
  const { s, d } = r;
  await ctx.db.query(
    "UPDATE fte_private.forms SET current_version=false WHERE id=$1 AND version=$2",
    [s.id, s.version],
  );
  if (correction)
    s.returnedFrom = { version: s.version, reviewerId: s.reviewerId };
  s.version++;
  s.status = "draft";
  s.sourceFileId = randomUUID();
  s.pdfId = randomUUID();
  s.prepared = null;
  s.validated = false;
  d.uploaded = false;
  delete d.stampId;
  delete d.submittedAt;
  delete d.comment;
  await persist(ctx.db, c, r);
}
