import { createHash } from "node:crypto";
import { Router, json, type Request } from "express";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  ecsAudit,
  ecsContracts,
  ecsManpower,
  ecsSopAccessLog,
  ecsSopContractLinks,
  ecsSopEvents,
  ecsSopFinalPdfs,
  ecsSopPeople,
  ecsSopSignatories,
  ecsSopSubmissions,
  ecsSopUploads,
  ecsSopVersions,
  ecsSopWorkerMonths,
  externalManpowerTable,
  odosSyncOutboxTable,
  userSignaturesTable,
  usersTable,
  type PublicUser,
} from "@workspace/db";
import { MAX_PAYROLL_FILE_BYTES, period as periodSchema } from "@workspace/db/ecs-payroll";
import {
  contractCodeOf,
  normalizeCode,
  normalizeName,
  parseInfotech,
  phaseProblems,
  signatoryRoles,
  sliceTotals,
  slicesOf,
  sopPhaseLabels,
  sopPhases,
  sopReference,
  type ContractSlice,
  type Figures,
  type LinkedContract,
  type InfotechReport,
  type SopLine,
  type SopPhase,
  type SopProblem,
  type SopStatus,
} from "@workspace/db/ecs-sop";
import { hasModuleAccess, isModuleViewOnly } from "../middlewares/auth";
import {
  auditRecord,
  isPayrollOperator,
  lockMaster,
  PayrollError,
  requirePayrollOperator,
  type Transaction,
} from "../lib/ecsPayrollStore";
import {
  codesInLiveSubmissions,
  contractLinks,
  earlierContractPicks,
  linkedContractsOf,
  currentVersion,
  displayName,
  eligibleSignatory,
  ensureSopGuards,
  lockSop,
  lockSubmission,
  nextReference,
  partiesOf,
  refreshWorkerMonths,
  requireParty,
  SOP_COLUMNS,
  SOP_TABLES,
  usersById,
  type Party,
  type Submission,
} from "../lib/ecsSop";
import { ecsSopPdf, type SopSigner } from "../lib/ecsSopPdf";
import { notifySop, type SopNotice } from "../lib/ecsSopMail";
import { enqueueManpowerUpserts, kickOdosSync } from "../lib/odosSync";
import { fetchOdosContracts } from "../lib/odosRead";
import type { OdosContractOption } from "@workspace/db/icp-srf";
import { appUrlFrom } from "../lib/payrollNotifications";
import { columnsReady, tablesReady } from "../lib/schemaReady";
import { savePeople } from "./ecsPayrollMaster";

/* ECS Payroll Document Review & Approval (SOP, Dec 2026), under the ECS
   payroll path: /sop/...

   Infotech file → preview → confirm: one DRAFT per contract in the file.
   Initiator assigns Reviewer and Approver, confirms Prepared By, submits.
   Reviewer forwards or returns (comment). Approver approves or rejects
   (reason). A rejected cycle is closed; the Initiator may start a linked
   resubmission. Submitted versions never change; a correction is a new
   version. Only the three parties may open a submission, and every open,
   PDF and source download is logged.

   Once a worker's Basic and OT submissions have both passed the Reviewer,
   their month goes to Contract Management (lib/ecsSop.ts). */

const router = Router();

router.use("/sop", async (_req, _res, next) => {
  if (!(await tablesReady(...SOP_TABLES)) || !(await columnsReady(...SOP_COLUMNS)))
    throw new PayrollError(
      503,
      "ECS payroll approval storage is unavailable. Apply migrations 20261216_ecs_sop.sql, 20261216_ecs_sop_contract_links.sql and 20261216_ecs_sop_multi_contract.sql.",
    );
  if (!(await ensureSopGuards()))
    throw new PayrollError(503, "ECS payroll approval safeguards could not be installed.");
  next();
});

const id = (raw: unknown) => {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new PayrollError(400, "Invalid id.");
  return n;
};

async function logAccess(submissionId: number, userId: number, action: string) {
  await db.insert(ecsSopAccessLog).values({ submissionId, userId, action });
}

async function event(
  tx: Transaction,
  sub: Pick<Submission, "id">,
  version: number,
  actor: PublicUser,
  action: string,
  comment = "",
) {
  await tx.insert(ecsSopEvents).values({
    submissionId: sub.id,
    version,
    action,
    actorId: actor.id,
    actorName: displayName(actor),
    comment,
  });
}

/* ─── Access ───────────────────────────────────────────────────────────── */

router.get("/sop/access", async (req, res) => {
  const user = req.user!;
  const roles = await db
    .select({ role: ecsSopSignatories.role })
    .from(ecsSopSignatories)
    .where(eq(ecsSopSignatories.userId, user.id));
  res.json({
    userId: user.id,
    operator: isPayrollOperator(user),
    reviewer: roles.some((r) => r.role === "reviewer"),
    approver: roles.some((r) => r.role === "approver"),
  });
});

/* ─── Signatories (HR and super admins maintain) ───────────────────────── */

router.get("/sop/signatories", async (req, res) => {
  const rows = await db
    .select({ role: ecsSopSignatories.role, user: usersTable })
    .from(ecsSopSignatories)
    .innerJoin(usersTable, eq(usersTable.id, ecsSopSignatories.userId));
  const shape = (u: typeof usersTable.$inferSelect) => ({
    id: u.id,
    name: displayName(u),
    email: u.email,
    active: u.status === "approved",
  });
  let candidates: ReturnType<typeof shape>[] = [];
  if (isPayrollOperator(req.user!)) {
    const users = await db.select().from(usersTable).where(eq(usersTable.status, "approved"));
    candidates = users
      .filter(
        (u) =>
          hasModuleAccess(u as PublicUser, "hr-administration") &&
          !isModuleViewOnly(u as PublicUser, "hr-administration"),
      )
      .map(shape)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  res.json({
    reviewers: rows.filter((r) => r.role === "reviewer").map((r) => shape(r.user)),
    approvers: rows.filter((r) => r.role === "approver").map((r) => shape(r.user)),
    candidates,
  });
});

const signatoriesBody = z.object({
  reviewers: z.array(z.number().int().positive()).max(200),
  approvers: z.array(z.number().int().positive()).max(200),
});

router.put("/sop/signatories", requirePayrollOperator, async (req, res) => {
  const body = signatoriesBody.parse(req.body);
  const actor = req.user!;
  await db.transaction(async (tx) => {
    const before = await tx.select().from(ecsSopSignatories);
    const wanted = new Set([...body.reviewers, ...body.approvers]);
    if (wanted.size) {
      const found = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(inArray(usersTable.id, [...wanted]));
      if (found.length !== wanted.size)
        throw new PayrollError(400, "One of the chosen people no longer exists.");
    }
    await tx.delete(ecsSopSignatories);
    const values = [
      ...[...new Set(body.reviewers)].map((userId) => ({ userId, role: "reviewer" as const, addedBy: actor.id })),
      ...[...new Set(body.approvers)].map((userId) => ({ userId, role: "approver" as const, addedBy: actor.id })),
    ];
    if (values.length) await tx.insert(ecsSopSignatories).values(values);
    await tx.insert(ecsAudit).values(
      auditRecord(
        actor,
        "set ECS payroll signatories",
        "ECS signatories",
        before.map((b) => ({ userId: b.userId, role: b.role })),
        values.map((v) => ({ userId: v.userId, role: v.role })),
      ),
    );
  });
  res.json({ ok: true });
});

/* ─── Upload: preview and confirm ──────────────────────────────────────── */

const cell = z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]);
const uploadBody = z.object({
  fileName: z.string().trim().min(1).max(200),
  fileBase64: z.string().min(1).max(Math.ceil((MAX_PAYROLL_FILE_BYTES * 4) / 3) + 8),
  phase: z.enum(sopPhases),
  cells: z.array(z.array(cell).max(300)).max(10000),
  matches: z.record(z.string(), z.union([z.number().int().positive(), z.literal("new")])).optional(),
  lockVersion: z.number().int().positive().optional(),
  /** Previewing a replacement file for this submission: its own workers are not duplicates. */
  replaceId: z.number().int().positive().optional(),
  /** ODOS master contracts chosen for a contract code in this file, by code; the first is the main one. */
  odosLinks: z
    .record(
      z.string(),
      z.union([z.number().int().positive(), z.array(z.number().int().positive()).min(1).max(20)]),
    )
    .optional(),
  /** With more than one ODOS contract for a code: each worker's own, by Infotech code. */
  workerContracts: z.record(z.string(), z.number().int().positive()).optional(),
});
type UploadBody = z.infer<typeof uploadBody>;

function decodeFile(body: UploadBody) {
  const content = Buffer.from(body.fileBase64, "base64");
  if (!content.length || content.length > MAX_PAYROLL_FILE_BYTES)
    throw new PayrollError(400, "Choose a non-empty Excel file up to 10 MB.");
  const zip = content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const ole = content.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  if (!zip && !ole || !/\.(xlsx|xls)$/i.test(body.fileName))
    throw new PayrollError(400, "Upload the Infotech payroll summary as an Excel file (.xlsx or .xls).");
  return content;
}

interface PersonMatch {
  code: string;
  name: string;
  kind: "known" | "suggested" | "new";
  manpowerId: number | null;
  manpowerName: string | null;
  candidates: { id: number; name: string }[];
  previousContract: string | null;
  /** Code of the contract the master list has now (C26-015), to compare with this file's. */
  previousCode: string | null;
}

async function matchPeople(
  tx: Transaction | typeof db,
  lines: SopLine[],
  chosen: UploadBody["matches"],
): Promise<PersonMatch[]> {
  const codes = lines.map((l) => l.code);
  if (!codes.length) return [];
  const known = await tx
    .select({ code: ecsSopPeople.code, manpowerId: ecsSopPeople.manpowerId, name: externalManpowerTable.name })
    .from(ecsSopPeople)
    .innerJoin(externalManpowerTable, eq(externalManpowerTable.id, ecsSopPeople.manpowerId))
    .where(inArray(ecsSopPeople.code, codes));
  const byCode = new Map(known.map((k) => [k.code, k]));
  const master = await tx
    .select({ staffId: ecsManpower.staffId, profile: ecsManpower.profile })
    .from(ecsManpower)
    .where(inArray(ecsManpower.staffId, codes));
  const contractOf = new Map(
    master.filter((m) => !m.profile.removedOn).map((m) => [m.staffId, m.profile.contractNumber]),
  );
  const unknown = lines.filter((l) => !byCode.has(l.code));
  let people: { id: number; name: string }[] = [];
  let linked = new Set<number>();
  if (unknown.length) {
    people = await tx
      .select({ id: externalManpowerTable.id, name: externalManpowerTable.name })
      .from(externalManpowerTable)
      .where(isNull(externalManpowerTable.lastWorkingDay));
    linked = new Set(
      (await tx.select({ id: ecsSopPeople.manpowerId }).from(ecsSopPeople)).map((r) => r.id),
    );
  }
  const free = people.filter((p) => !linked.has(p.id));
  // One person per code: a person picked for an earlier code is not offered again.
  const taken = new Set<number>();
  return lines.map((l) => {
    const k = byCode.get(l.code);
    const previousContract = contractOf.get(l.code) ?? null;
    const previousCode = previousContract ? contractCodeOf(previousContract) : null;
    if (k)
      return {
        code: l.code,
        name: l.name,
        kind: "known" as const,
        manpowerId: k.manpowerId,
        manpowerName: k.name,
        candidates: [],
        previousContract,
        previousCode,
      };
    const key = normalizeName(l.name);
    const tokens = new Set(key.split(" ").filter((t) => t.length > 1));
    const exact = free.filter((p) => !taken.has(p.id) && normalizeName(p.name) === key);
    const near = free
      .filter((p) => !taken.has(p.id) && !exact.includes(p))
      .map((p) => ({
        p,
        score: normalizeName(p.name)
          .split(" ")
          .filter((t) => tokens.has(t)).length,
      }))
      .filter((x) => x.score >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((x) => x.p);
    const candidates = [...exact, ...near].slice(0, 6);
    const pick = chosen?.[l.code];
    const suggested = exact.length === 1 ? exact[0] : null;
    const manpower =
      pick === "new"
        ? null
        : typeof pick === "number"
          ? (free.find((p) => p.id === pick) ?? null)
          : suggested;
    if (typeof pick === "number" && (!manpower || taken.has(manpower.id)))
      throw new PayrollError(
        409,
        `The person chosen for ${l.code} is not available. Preview the file again.`,
      );
    if (manpower) taken.add(manpower.id);
    return {
      code: l.code,
      name: l.name,
      kind: manpower ? ("suggested" as const) : ("new" as const),
      manpowerId: manpower?.id ?? null,
      manpowerName: manpower?.name ?? null,
      candidates,
      previousContract,
      previousCode,
    };
  });
}

interface OdosLink {
  /** Main one first. With more than one, each worker is given one of them. */
  contracts: LinkedContract[];
  /** Already stored for this contract code (nothing to save on confirm). */
  saved: boolean;
}

/** Where a worker's Contract Management contract pick came from. */
type PickSource = "only" | "chosen" | "otherPhase" | "lastMonth";

const wantedIds = (v: number | number[] | undefined) =>
  v === undefined ? undefined : [...new Set(Array.isArray(v) ? v : [v])];

const sameLink = (a: LinkedContract[], b: LinkedContract[]) =>
  a.length === b.length &&
  a.every((c, i) => c.odosContractId === b[i].odosContractId && c.odosLabel === b[i].odosLabel);

const shortLabel = (c: LinkedContract | undefined) => c?.odosCtrNumber || c?.odosLabel || "another contract";

interface Analysis {
  report: InfotechReport;
  phase: SopPhase;
  period: string | null;
  slices: (ContractSlice & {
    totals: Figures;
    pax: number;
    nett: number;
    problems: SopProblem[];
    people: PersonMatch[];
    /** The HRMS ECS contract this code belongs to ("C26-015 PCMSB ..."), or the code for a new one. */
    ecsContractNumber: string;
    odosLink: OdosLink | null;
    /** Per line: where its Contract Management contract came from. */
    pickSources: (PickSource | null)[];
  })[];
  problems: SopProblem[];
  blocked: boolean;
  odosContracts: OdosContractOption[] | null;
}

/** The HRMS ECS contract whose number starts with this code, active ones first. */
async function ecsContractNumbers(tx: Transaction | typeof db) {
  const rows = await tx
    .select({ number: ecsContracts.number, active: ecsContracts.active })
    .from(ecsContracts);
  return (code: string) => {
    const same = rows.filter((r) => contractCodeOf(r.number) === code);
    return (same.find((r) => r.active) ?? same[0])?.number ?? null;
  };
}

async function loadOdosContracts(problems: SopProblem[]) {
  try {
    return await fetchOdosContracts();
  } catch (err) {
    problems.push({
      level: "warning",
      message: `Contract Management could not be reached: ${(err as Error).message}`,
    });
    return null;
  }
}

async function analyze(
  tx: Transaction | typeof db,
  body: UploadBody,
  exceptSubmissionId?: number,
): Promise<Analysis> {
  const report = parseInfotech(body.cells);
  const problems: SopProblem[] = [...report.problems, ...phaseProblems(report, body.phase)];
  const slices = slicesOf(report);
  const odosContracts = slices.length ? await loadOdosContracts(problems) : null;
  const saved = await contractLinks(tx, slices.map((s) => s.contractCode));
  const ecsNumberOf = await ecsContractNumbers(tx);
  const links = new Map<string, OdosLink | null>();
  for (const s of slices) {
    const pick = wantedIds(body.odosLinks?.[s.contractCode]);
    const stored = saved.get(s.contractCode);
    const wanted = pick ?? stored?.contracts.map((c) => c.odosContractId);
    let link: OdosLink | null = null;
    if (wanted?.length) {
      const options = odosContracts ? wanted.map((id) => odosContracts.find((o) => o.id === id)) : null;
      const storedIds = stored?.contracts.map((c) => c.odosContractId).join(",");
      if (options && options.every((o) => !!o)) {
        const contracts = options.map((o) => ({
          odosContractId: o!.id,
          odosLabel: o!.label,
          odosCtrNumber: o!.ctrNumber,
        }));
        link = { contracts, saved: !!stored && sameLink(stored.contracts, contracts) };
      } else if (!odosContracts && stored && storedIds === wanted.join(","))
        link = { contracts: stored.contracts, saved: true }; // unreachable now, but checked when it was saved
      else if (odosContracts)
        problems.push({
          level: "error",
          message: `A Contract Management contract linked to ${s.contractCode} no longer exists. Choose it again.`,
          contractCode: s.contractCode,
        });
      else
        problems.push({
          level: "error",
          message: `Contract Management could not be reached to check the contract chosen for ${s.contractCode}. Try again shortly.`,
          contractCode: s.contractCode,
        });
    } else
      problems.push({
        level: "error",
        message: `Choose the Contract Management contract for ${s.contractCode}.`,
        contractCode: s.contractCode,
      });
    links.set(s.contractCode, link);
  }
  // One worker, one Contract Management contract: with several linked to a
  // code, each worker needs a pick (theirs, else this month's other phase,
  // else their last month).
  const pickSources = new Map<string, (PickSource | null)[]>();
  const earlier = report.period
    ? await earlierContractPicks(
        tx,
        report.period,
        body.phase,
        slices.flatMap((s) => s.lines.map((l) => l.code)),
        exceptSubmissionId,
      )
    : { otherPhase: new Map<string, number>(), lastMonth: new Map<string, number>() };
  const otherPhaseLabel = sopPhaseLabels[body.phase === "basic" ? "ot" : "basic"];
  for (const s of slices) {
    const contracts = links.get(s.contractCode)?.contracts ?? [];
    const ids = contracts.map((c) => c.odosContractId);
    const sources: (PickSource | null)[] = [];
    s.lines = s.lines.map((l) => {
      let pick: number | null = null;
      let source: PickSource | null = null;
      const chosen = body.workerContracts?.[l.code];
      const other = earlier.otherPhase.get(l.code);
      const last = earlier.lastMonth.get(l.code);
      // With one contract nothing is stored: the month follows the code's main contract.
      if (ids.length === 1) source = "only";
      else if (ids.length > 1) {
        if (chosen !== undefined && ids.includes(chosen)) [pick, source] = [chosen, "chosen"];
        else if (other !== undefined && ids.includes(other)) [pick, source] = [other, "otherPhase"];
        else if (last !== undefined && ids.includes(last)) [pick, source] = [last, "lastMonth"];
        if (chosen !== undefined && !ids.includes(chosen))
          problems.push({
            level: "error",
            message: `The Contract Management contract chosen for ${l.code} ${l.name} is not linked to ${s.contractCode}.`,
            code: l.code,
            contractCode: s.contractCode,
          });
        else if (pick === null)
          problems.push({
            level: "error",
            message: `Choose the Contract Management contract for ${l.code} ${l.name}.`,
            code: l.code,
            contractCode: s.contractCode,
          });
        else if (other !== undefined && other !== pick)
          problems.push({
            level: "warning",
            message: `${l.code} ${l.name} goes to ${shortLabel(contracts.find((c) => c.odosContractId === pick))} here but to ${shortLabel(contracts.find((c) => c.odosContractId === other))} in this month's ${otherPhaseLabel} submission. Contract Management uses the newer submission's choice.`,
            code: l.code,
            contractCode: s.contractCode,
          });
      }
      sources.push(source);
      return { ...l, odosContractId: pick };
    });
    pickSources.set(s.contractCode, sources);
  }
  if (report.period) {
    const live = await codesInLiveSubmissions(tx, report.period, body.phase, exceptSubmissionId);
    for (const s of slices)
      for (const l of s.lines) {
        const ref = live.get(l.code);
        if (ref)
          problems.push({
            level: "error",
            message: `${l.code} ${l.name} is already in ${ref} for this month and phase. Reject or correct that submission instead.`,
            code: l.code,
            contractCode: s.contractCode,
          });
      }
  }
  const people = await matchPeople(tx, slices.flatMap((s) => s.lines), body.matches);
  const peopleBy = new Map(people.map((p) => [p.code, p]));
  for (const p of people)
    if (p.kind === "known" && p.manpowerName && normalizeName(p.manpowerName) !== normalizeName(p.name))
      problems.push({
        level: "warning",
        message: `${p.code} is ${p.manpowerName} in HRMS but ${p.name} in this file.`,
        code: p.code,
      });
  return {
    report,
    phase: body.phase,
    period: report.period,
    slices: slices.map((s) => ({
      ...s,
      ...sliceTotals(s.lines),
      problems: problems.filter((p) => p.contractCode === s.contractCode),
      people: s.lines.map((l) => peopleBy.get(l.code)!),
      ecsContractNumber: ecsNumberOf(s.contractCode) ?? s.contractCode,
      odosLink: links.get(s.contractCode) ?? null,
      pickSources: pickSources.get(s.contractCode) ?? s.lines.map(() => null),
    })),
    problems,
    blocked: problems.some((p) => p.level === "error"),
    odosContracts,
  };
}

function previewOf(a: Analysis) {
  return {
    period: a.period,
    phase: a.phase,
    reportDate: a.report.reportDate,
    company: a.report.company,
    problems: a.problems,
    blocked: a.blocked,
    odosContracts: a.odosContracts?.map((o) => ({ id: o.id, label: o.label, ctrNumber: o.ctrNumber, client: o.client })) ?? null,
    contracts: a.slices.map((s) => ({
      contractCode: s.contractCode,
      contractName: s.contractName,
      ecsContractNumber: s.ecsContractNumber,
      odosLink: s.odosLink,
      pax: s.pax,
      nettSen: s.nett,
      problems: s.problems,
      people: s.people.map((p, i) => ({
        ...p,
        nettSen: s.lines[i].figures.nett,
        odosContractId: s.lines[i].odosContractId ?? null,
        contractFrom: s.pickSources[i] ?? null,
      })),
    })),
  };
}

/** Links each code to an HRMS person (creating new people), and keeps the ECS master list's contract current. */
async function registerPeople(
  tx: Transaction,
  actor: PublicUser,
  period: string,
  slices: Analysis["slices"],
) {
  const created: number[] = [];
  for (const s of slices)
    for (const p of s.people) {
      if (p.kind === "known") continue;
      let manpowerId = p.manpowerId;
      if (!manpowerId) {
        const [row] = await tx
          .insert(externalManpowerTable)
          .values({
            name: p.name,
            contractTerm: "CTR",
            level: "Non Executive",
            remark: `Registered from the Infotech payroll file (code ${p.code}).`,
            createdBy: actor.id,
            updatedBy: actor.id,
          })
          .returning({ id: externalManpowerTable.id });
        manpowerId = row.id;
        created.push(row.id);
      }
      await tx.insert(ecsSopPeople).values({ code: p.code, manpowerId });
      await tx.insert(ecsAudit).values(
        auditRecord(actor, "link ECS payroll code", p.code, null, {
          manpowerId,
          name: p.name,
          created: !p.manpowerId,
        }),
      );
    }
  if (created.length) await enqueueManpowerUpserts(tx, created);

  // The ECS master list follows the latest payroll file: code, name and contract.
  await lockMaster(tx);
  const effectiveFrom = `${period}-01`;
  const codes = slices.flatMap((s) => s.lines.map((l) => l.code));
  const previous = new Map(
    (await tx.select().from(ecsManpower).where(inArray(ecsManpower.staffId, codes))).map((m) => [
      m.staffId,
      m,
    ]),
  );
  const updates = [];
  for (const s of slices)
    for (const l of s.lines) {
      const prev = previous.get(l.code);
      if (prev && prev.effectiveFrom > effectiveFrom) continue; // an older month never rewrites a newer assignment
      if (
        prev &&
        !prev.profile.removedOn &&
        prev.profile.contractNumber === s.ecsContractNumber &&
        prev.profile.fullName === l.name
      )
        continue;
      updates.push({
        profile: {
          identity: "",
          position: "",
          department: "",
          employmentStatus: "Active" as const,
          joined: null,
          left: null,
          projectCode: "",
          ...(prev ? (({ removedOn, ...rest }) => rest)(prev.profile) : {}),
          staffId: l.code,
          fullName: l.name,
          contractNumber: s.ecsContractNumber,
        },
        previous: prev,
      });
    }
  await savePeople(tx, actor, updates, effectiveFrom);
  for (const s of slices)
    await tx
      .update(ecsContracts)
      .set({ name: s.contractName })
      .where(and(eq(ecsContracts.number, s.ecsContractNumber), eq(ecsContracts.name, s.ecsContractNumber)));
}

/** Stores the ODOS contracts for an ECS contract code (main one first), with an audit row when they change. */
async function saveContractLink(
  tx: Transaction,
  actor: PublicUser,
  contractCode: string,
  contracts: LinkedContract[],
) {
  const [row] = await tx
    .select()
    .from(ecsSopContractLinks)
    .where(eq(ecsSopContractLinks.contractCode, contractCode));
  const before = row ? linkedContractsOf(row) : null;
  if (before && sameLink(before, contracts)) return false;
  const [main, ...others] = contracts;
  const values = {
    odosContractId: main.odosContractId,
    odosLabel: main.odosLabel,
    odosCtrNumber: main.odosCtrNumber,
    others,
    updatedBy: actor.id,
    updatedAt: new Date(),
  };
  await tx
    .insert(ecsSopContractLinks)
    .values({ contractCode, ...values })
    .onConflictDoUpdate({ target: ecsSopContractLinks.contractCode, set: values });
  const brief = (list: LinkedContract[]) => list.map((c) => ({ odosContractId: c.odosContractId, odosLabel: c.odosLabel }));
  await tx.insert(ecsAudit).values(
    auditRecord(
      actor,
      "link ECS contract to Contract Management",
      contractCode,
      before ? { contracts: brief(before) } : null,
      { contracts: brief(contracts) },
    ),
  );
  return true;
}

async function storeUpload(tx: Transaction, body: UploadBody, a: Analysis, actor: PublicUser) {
  const content = decodeFile(body);
  const [upload] = await tx
    .insert(ecsSopUploads)
    .values({
      fileName: body.fileName,
      content,
      sha256: createHash("sha256").update(content).digest("hex"),
      period: a.period!,
      phase: a.phase,
      report: a.report,
      uploadedBy: actor.id,
    })
    .returning({ id: ecsSopUploads.id });
  return upload.id;
}

router.post("/sop/uploads/preview", json({ limit: "40mb" }), async (req, res) => {
  const body = uploadBody.parse(req.body);
  if (!isPayrollOperator(req.user!)) throw new PayrollError(403, "Payroll HR access is required.");
  decodeFile(body);
  res.json(previewOf(await analyze(db, body, body.replaceId)));
});

router.post("/sop/uploads/confirm", requirePayrollOperator, json({ limit: "40mb" }), async (req, res) => {
  const body = uploadBody.parse(req.body);
  const actor = req.user!;
  const result = await db.transaction(async (tx) => {
    await lockSop(tx);
    const a = await analyze(tx, body);
    if (a.blocked || !a.period)
      throw new PayrollError(409, "Fix the errors in the file before creating submissions.");
    if (!a.slices.some((s) => s.lines.length))
      throw new PayrollError(400, "The file has no workers.");
    const uploadId = await storeUpload(tx, body, a, actor);
    await registerPeople(tx, actor, a.period, a.slices);
    for (const s of a.slices)
      if (s.odosLink && !s.odosLink.saved) await saveContractLink(tx, actor, s.contractCode, s.odosLink.contracts);
    const created: { id: number; reference: string; contractCode: string }[] = [];
    for (const s of a.slices) {
      if (!s.lines.length) continue;
      const year = Number(a.period.slice(0, 4));
      const reference = sopReference(year, await nextReference(tx, year));
      const [sub] = await tx
        .insert(ecsSopSubmissions)
        .values({
          reference,
          period: a.period,
          phase: a.phase,
          contractCode: s.contractCode,
          contractName: s.contractName,
          initiatorId: actor.id,
        })
        .returning();
      await tx.insert(ecsSopVersions).values({
        submissionId: sub.id,
        version: 1,
        uploadId,
        lines: s.lines,
        totals: s.totals,
        totalPax: s.pax,
        totalNettSen: s.nett,
      });
      await event(tx, sub, 1, actor, "created", `Imported from ${body.fileName}`);
      created.push({ id: sub.id, reference, contractCode: s.contractCode });
    }
    return created;
  });
  kickOdosSync();
  res.status(201).json({ submissions: result });
});

/* ─── Contract links (ECS contract code → ODOS master contract) ────────── */

router.get("/sop/contract-links", requirePayrollOperator, async (_req, res) => {
  const problems: SopProblem[] = [];
  const [contracts, links, used, odos] = await Promise.all([
    db.select({ number: ecsContracts.number, name: ecsContracts.name, active: ecsContracts.active }).from(ecsContracts),
    contractLinks(db),
    db.selectDistinct({ code: ecsSopSubmissions.contractCode, name: ecsSopSubmissions.contractName }).from(ecsSopSubmissions),
    loadOdosContracts(problems),
  ]);
  const rows = new Map<string, { contractCode: string; name: string }>();
  for (const c of contracts)
    if (c.active) rows.set(contractCodeOf(c.number), { contractCode: contractCodeOf(c.number), name: c.name });
  for (const u of used)
    if (!rows.has(u.code)) rows.set(u.code, { contractCode: u.code, name: u.name });
  for (const code of links.keys())
    if (!rows.has(code)) rows.set(code, { contractCode: code, name: code });
  res.json({
    odosContracts: odos?.map((o) => ({ id: o.id, label: o.label, ctrNumber: o.ctrNumber, client: o.client })) ?? null,
    problems,
    contracts: [...rows.values()]
      .sort((a, b) => a.contractCode.localeCompare(b.contractCode))
      .map((r) => {
        const l = links.get(r.contractCode);
        return {
          ...r,
          linked: l?.contracts ?? [],
          updatedAt: l?.updatedAt ?? null,
        };
      }),
  });
});

const linkBody = z
  .object({
    contractCode: z.string().trim().min(1).max(100),
    /** Main one first. */
    odosContractIds: z.array(z.number().int().positive()).min(1).max(20).optional(),
    odosContractId: z.number().int().positive().optional(),
  })
  .refine((b) => b.odosContractIds || b.odosContractId, "Choose at least one Contract Management contract.");

router.put("/sop/contract-links", requirePayrollOperator, async (req, res) => {
  const body = linkBody.parse(req.body);
  const code = contractCodeOf(body.contractCode);
  const ids = wantedIds(body.odosContractIds ?? body.odosContractId)!;
  const odos = await fetchOdosContracts();
  const contracts: LinkedContract[] = [];
  for (const wanted of ids) {
    const option = odos.find((o) => o.id === wanted);
    if (!option) throw new PayrollError(400, "Choose contracts that exist in Contract Management.");
    contracts.push({ odosContractId: option.id, odosLabel: option.label, odosCtrNumber: option.ctrNumber });
  }
  const actor = req.user!;
  const changed = await db.transaction(async (tx) => {
    await lockSop(tx);
    const changed = await saveContractLink(tx, actor, code, contracts);
    if (!changed) return false;
    // Months already sent follow: a worker whose pick is still linked stays,
    // everyone else moves to the main contract in ODOS.
    const months = await tx
      .select({ period: ecsSopWorkerMonths.period, code: ecsSopWorkerMonths.code })
      .from(ecsSopWorkerMonths)
      .where(eq(ecsSopWorkerMonths.contractCode, code));
    const byPeriod = new Map<string, string[]>();
    for (const m of months) byPeriod.set(m.period, [...(byPeriod.get(m.period) ?? []), m.code]);
    for (const [period, codes] of byPeriod) await refreshWorkerMonths(tx, period, codes);
    return true;
  });
  if (changed) kickOdosSync(true);
  res.json({ ok: true, changed });
});

/* ─── Lists ────────────────────────────────────────────────────────────── */

router.get("/sop/submissions", async (req, res) => {
  const user = req.user!;
  const operator = isPayrollOperator(user);
  const period = typeof req.query.period === "string" && periodSchema.safeParse(req.query.period).success
    ? req.query.period
    : null;
  const party = sql`(${ecsSopSubmissions.initiatorId} = ${user.id} OR ${ecsSopSubmissions.reviewerId} = ${user.id} OR ${ecsSopSubmissions.approverId} = ${user.id})`;
  const rows = await db
    .select({ sub: ecsSopSubmissions, pax: ecsSopVersions.totalPax, nett: ecsSopVersions.totalNettSen })
    .from(ecsSopSubmissions)
    .innerJoin(
      ecsSopVersions,
      and(
        eq(ecsSopVersions.submissionId, ecsSopSubmissions.id),
        eq(ecsSopVersions.version, ecsSopSubmissions.currentVersion),
      ),
    )
    .where(
      and(
        period ? eq(ecsSopSubmissions.period, period) : undefined,
        operator && req.query.scope !== "mine" ? undefined : party,
      ),
    )
    .orderBy(desc(ecsSopSubmissions.id))
    .limit(500);
  const users = await usersById(
    rows.flatMap((r) => [r.sub.initiatorId, r.sub.reviewerId, r.sub.approverId]),
  );
  const name = (uid: number | null) => (uid ? displayName(users.get(uid) ?? {}) || null : null);
  res.json({
    submissions: rows.map(({ sub, pax, nett }) => {
      const you = partiesOf(sub, user.id);
      return {
        id: sub.id,
        reference: sub.reference,
        period: sub.period,
        phase: sub.phase,
        contractCode: sub.contractCode,
        contractName: sub.contractName,
        status: sub.status,
        version: sub.currentVersion,
        initiator: name(sub.initiatorId),
        reviewer: name(sub.reviewerId),
        approver: name(sub.approverId),
        pax,
        nettSen: you.length ? nett : null,
        you,
        canOpen: you.length > 0,
        updatedAt: sub.updatedAt.toISOString(),
      };
    }),
  });
});

router.get("/sop/inbox", async (req, res) => {
  const uid = req.user!.id;
  const [row] = await db
    .select({
      toReview: sql<number>`count(*) filter (where ${ecsSopSubmissions.reviewerId} = ${uid} and ${ecsSopSubmissions.status} = 'pending_review')::int`,
      toApprove: sql<number>`count(*) filter (where ${ecsSopSubmissions.approverId} = ${uid} and ${ecsSopSubmissions.status} = 'pending_approval')::int`,
      returned: sql<number>`count(*) filter (where ${ecsSopSubmissions.initiatorId} = ${uid} and ${ecsSopSubmissions.status} = 'returned')::int`,
      drafts: sql<number>`count(*) filter (where ${ecsSopSubmissions.initiatorId} = ${uid} and ${ecsSopSubmissions.status} = 'draft')::int`,
    })
    .from(ecsSopSubmissions);
  res.json(row);
});

/** Per worker for one month: is Basic in, is OT in, has Contract Management got it. No amounts. */
router.get("/sop/months", requirePayrollOperator, async (req, res) => {
  const period = periodSchema.parse(req.query.period);
  const people = await db
    .select({
      code: ecsSopPeople.code,
      manpowerId: ecsSopPeople.manpowerId,
      name: externalManpowerTable.name,
      lastWorkingDay: externalManpowerTable.lastWorkingDay,
    })
    .from(ecsSopPeople)
    .innerJoin(externalManpowerTable, eq(externalManpowerTable.id, ecsSopPeople.manpowerId));
  const subs = await db
    .select({ sub: ecsSopSubmissions, lines: ecsSopVersions.lines })
    .from(ecsSopSubmissions)
    .innerJoin(
      ecsSopVersions,
      and(
        eq(ecsSopVersions.submissionId, ecsSopSubmissions.id),
        eq(ecsSopVersions.version, ecsSopSubmissions.currentVersion),
      ),
    )
    .where(eq(ecsSopSubmissions.period, period));
  const master = new Map(
    (await db.select().from(ecsManpower)).map((m) => [m.staffId, m.profile.contractNumber]),
  );
  const months = await db.select().from(ecsSopWorkerMonths).where(eq(ecsSopWorkerMonths.period, period));
  const monthBy = new Map(months.map((m) => [m.manpowerId, m]));
  const outbox = months.length
    ? await db
        .select({
          hrmsId: odosSyncOutboxTable.hrmsId,
          deliveredAt: odosSyncOutboxTable.deliveredAt,
          lastError: odosSyncOutboxTable.lastError,
          id: odosSyncOutboxTable.id,
        })
        .from(odosSyncOutboxTable)
        .where(
          and(
            eq(odosSyncOutboxTable.event, "ecs_payroll_month.upserted"),
            inArray(odosSyncOutboxTable.hrmsId, months.map((m) => m.id)),
          ),
        )
    : [];
  const lastSend = new Map<number, (typeof outbox)[number]>();
  for (const o of outbox) {
    const prev = lastSend.get(o.hrmsId);
    if (!prev || o.id > prev.id) lastSend.set(o.hrmsId, o);
  }
  const partFor = (phase: SopPhase, code: string) => {
    let best: { reference: string; status: SopStatus; id: number; contractCode: string } | null = null;
    for (const { sub, lines } of subs) {
      if (sub.phase !== phase || !lines.some((l) => l.code === code)) continue;
      const rank = (s: { status: string; id: number }) => (s.status === "rejected" ? 0 : 1e9) + s.id;
      if (!best || rank(sub) > rank(best))
        best = { reference: sub.reference, status: sub.status as SopStatus, id: sub.id, contractCode: sub.contractCode };
    }
    return best;
  };
  const start = `${period}-01`;
  const rows = people
    .filter((p) => !p.lastWorkingDay || p.lastWorkingDay >= start)
    .map((p) => {
      const basic = partFor("basic", p.code);
      const ot = partFor("ot", p.code);
      const m = monthBy.get(p.manpowerId);
      const send = m ? lastSend.get(m.id) : undefined;
      return {
        code: p.code,
        manpowerId: p.manpowerId,
        name: p.name,
        contractCode: ot?.contractCode ?? basic?.contractCode ?? master.get(p.code) ?? null,
        basic,
        ot,
        cm: m
          ? {
              status: m.status,
              updatedAt: m.updatedAt.toISOString(),
              delivered: send ? !!send.deliveredAt && (!send.lastError || send.lastError === "superseded") : false,
              error: send && !send.deliveredAt ? send.lastError : null,
            }
          : null,
      };
    })
    .sort((a, b) => (a.contractCode ?? "").localeCompare(b.contractCode ?? "") || a.name.localeCompare(b.name));
  res.json({ period, rows });
});

/* ─── One submission ───────────────────────────────────────────────────── */

async function loadForUser(subId: number, user: PublicUser) {
  const [sub] = await db.select().from(ecsSopSubmissions).where(eq(ecsSopSubmissions.id, subId));
  if (!sub) throw new PayrollError(404, "ECS payroll submission not found, or it is not assigned to you.");
  requireParty(sub, user);
  return sub;
}

function allowedActions(sub: Submission, you: Party[], unsubmitted: boolean, prepared: boolean, linkedOn: boolean) {
  const a: string[] = [];
  const initiator = you.includes("initiator");
  if (initiator && (sub.status === "draft" || sub.status === "returned")) {
    a.push("assign", "replace");
    if (unsubmitted && !prepared) a.push("confirm_prepared");
    if ((unsubmitted ? prepared : sub.status === "returned") && sub.reviewerId && sub.approverId)
      a.push(sub.status === "returned" ? "resubmit" : "submit");
    if (sub.status === "draft" && unsubmitted && sub.currentVersion === 1) a.push("discard");
  }
  if (you.includes("reviewer") && sub.status === "pending_review") a.push("forward", "return");
  if (you.includes("approver") && sub.status === "pending_approval") a.push("approve", "reject");
  if (initiator && sub.status === "rejected" && !linkedOn) a.push("resubmit_linked");
  return a;
}

async function signersOf(sub: Submission, version: typeof ecsSopVersions.$inferSelect) {
  const events = await db
    .select()
    .from(ecsSopEvents)
    .where(and(eq(ecsSopEvents.submissionId, sub.id), eq(ecsSopEvents.version, version.version)));
  const reviewed = events.find((e) => e.action === "forwarded");
  const approved = events.find((e) => e.action === "approved");
  const reviewerId = version.reviewerId ?? sub.reviewerId;
  const approverId = version.approverId ?? sub.approverId;
  const ids = [version.preparedBy ?? sub.initiatorId, reviewerId, approverId];
  const users = await usersById(ids);
  const sigs = new Map(
    (
      await db
        .select()
        .from(userSignaturesTable)
        .where(inArray(userSignaturesTable.userId, ids.filter((x): x is number => !!x)))
    ).map((s) => [s.userId, s.image]),
  );
  const signer = (
    role: SopSigner["role"],
    title: string,
    uid: number | null,
    at: Date | null,
  ): SopSigner => ({
    role,
    title,
    name: uid ? displayName(users.get(uid) ?? {}) || null : null,
    at,
    signature: uid && at ? (sigs.get(uid) ?? null) : null,
  });
  return [
    signer("PREPARED BY", "Payroll Initiator", version.preparedBy ?? sub.initiatorId, version.preparedAt),
    signer("REVIEWED BY", "Assigned Reviewer", reviewerId, reviewed?.at ?? null),
    signer("APPROVED BY", "Assigned Approver", approverId, approved?.at ?? null),
  ];
}

router.get("/sop/submissions/:id", async (req, res) => {
  const user = req.user!;
  const sub = await loadForUser(id(req.params.id), user);
  const versions = await db
    .select({ v: ecsSopVersions, fileName: ecsSopUploads.fileName, report: ecsSopUploads.report })
    .from(ecsSopVersions)
    .innerJoin(ecsSopUploads, eq(ecsSopUploads.id, ecsSopVersions.uploadId))
    .where(eq(ecsSopVersions.submissionId, sub.id))
    .orderBy(ecsSopVersions.version);
  const current = versions.find((x) => x.v.version === sub.currentVersion)!;
  const events = await db
    .select()
    .from(ecsSopEvents)
    .where(eq(ecsSopEvents.submissionId, sub.id))
    .orderBy(ecsSopEvents.id);
  const linked = await db
    .select({ id: ecsSopSubmissions.id, reference: ecsSopSubmissions.reference, status: ecsSopSubmissions.status })
    .from(ecsSopSubmissions)
    .where(eq(ecsSopSubmissions.linkedFromId, sub.id));
  const [linkedFrom] = sub.linkedFromId
    ? await db
        .select({ id: ecsSopSubmissions.id, reference: ecsSopSubmissions.reference })
        .from(ecsSopSubmissions)
        .where(eq(ecsSopSubmissions.id, sub.linkedFromId))
    : [];
  const users = await usersById([
    sub.initiatorId,
    sub.reviewerId,
    sub.approverId,
    ...versions.map((x) => x.v.preparedBy),
  ]);
  const person = (uid: number | null) =>
    uid ? { id: uid, name: displayName(users.get(uid) ?? {}) } : null;
  const you = partiesOf(sub, user.id);
  const unsubmitted = !current.v.submittedAt;
  const signers = await signersOf(sub, current.v);
  await logAccess(sub.id, user.id, "open");
  res.json({
    submission: {
      id: sub.id,
      reference: sub.reference,
      period: sub.period,
      phase: sub.phase,
      contractCode: sub.contractCode,
      contractName: sub.contractName,
      status: sub.status,
      currentVersion: sub.currentVersion,
      lockVersion: sub.lockVersion,
      createdAt: sub.createdAt.toISOString(),
      updatedAt: sub.updatedAt.toISOString(),
      linkedFrom: linkedFrom ?? null,
      linkedTo: linked,
    },
    parties: {
      initiator: person(sub.initiatorId),
      reviewer: person(sub.reviewerId),
      approver: person(sub.approverId),
    },
    you,
    actions: allowedActions(sub, you, unsubmitted, !!current.v.preparedAt, linked.length > 0),
    unsubmitted,
    current: {
      version: current.v.version,
      lines: current.v.lines,
      totals: current.v.totals,
      totalPax: current.v.totalPax,
      totalNettSen: current.v.totalNettSen,
      fileName: current.fileName,
      warnings: current.report.problems.filter(
        (p) => p.level === "warning" && (!p.contractCode || p.contractCode === sub.contractCode),
      ),
    },
    versions: versions.map(({ v, fileName }) => ({
      version: v.version,
      totalPax: v.totalPax,
      totalNettSen: v.totalNettSen,
      fileName,
      preparedBy: person(v.preparedBy),
      preparedAt: v.preparedAt?.toISOString() ?? null,
      submittedAt: v.submittedAt?.toISOString() ?? null,
    })),
    signers: signers.map((s) => ({
      role: s.role,
      name: s.name,
      at: s.at?.toISOString() ?? null,
      signed: !!s.signature,
    })),
    events: events.map((e) => ({
      id: e.id,
      version: e.version,
      action: e.action,
      actorName: e.actorName,
      comment: e.comment,
      at: e.at.toISOString(),
    })),
  });
});

async function renderPdf(sub: Submission) {
  const [row] = await db
    .select({ v: ecsSopVersions, fileName: ecsSopUploads.fileName })
    .from(ecsSopVersions)
    .innerJoin(ecsSopUploads, eq(ecsSopUploads.id, ecsSopVersions.uploadId))
    .where(and(eq(ecsSopVersions.submissionId, sub.id), eq(ecsSopVersions.version, sub.currentVersion)));
  const [linkedFrom] = sub.linkedFromId
    ? await db
        .select({ reference: ecsSopSubmissions.reference })
        .from(ecsSopSubmissions)
        .where(eq(ecsSopSubmissions.id, sub.linkedFromId))
    : [];
  return ecsSopPdf({
    reference: sub.reference,
    status: sub.status as SopStatus,
    version: row.v.version,
    period: sub.period,
    phase: sub.phase as SopPhase,
    contractCode: sub.contractCode,
    contractName: sub.contractName,
    totalPax: row.v.totalPax,
    totalNettSen: row.v.totalNettSen,
    sourceFile: row.fileName,
    linkedFrom: linkedFrom?.reference ?? null,
    signers: await signersOf(sub, row.v),
    generatedAt: new Date(),
  });
}

router.get("/sop/submissions/:id/pdf", async (req, res) => {
  const user = req.user!;
  const sub = await loadForUser(id(req.params.id), user);
  const [stored] = await db.select().from(ecsSopFinalPdfs).where(eq(ecsSopFinalPdfs.submissionId, sub.id));
  const pdf = stored?.content ?? (await renderPdf(sub));
  await logAccess(sub.id, user.id, "pdf");
  res
    .type("application/pdf")
    .setHeader(
      "Content-Disposition",
      `${req.query.download ? "attachment" : "inline"}; filename="${sub.reference}${stored ? "" : `-${sub.status}`}.pdf"`,
    )
    .send(pdf);
});

router.get("/sop/submissions/:id/source", async (req, res) => {
  const user = req.user!;
  const sub = await loadForUser(id(req.params.id), user);
  const version = req.query.version ? id(req.query.version) : sub.currentVersion;
  const [row] = await db
    .select({ fileName: ecsSopUploads.fileName, content: ecsSopUploads.content })
    .from(ecsSopVersions)
    .innerJoin(ecsSopUploads, eq(ecsSopUploads.id, ecsSopVersions.uploadId))
    .where(and(eq(ecsSopVersions.submissionId, sub.id), eq(ecsSopVersions.version, version)));
  if (!row) throw new PayrollError(404, "That version does not exist.");
  await logAccess(sub.id, user.id, "source");
  const ascii = row.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res
    .type(/\.xls$/i.test(row.fileName) ? "application/vnd.ms-excel" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    .setHeader(
      "Content-Disposition",
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
    )
    .send(row.content);
});

router.get("/sop/submissions/:id/access-log", async (req, res) => {
  const sub = await loadForUser(id(req.params.id), req.user!);
  const rows = await db
    .select()
    .from(ecsSopAccessLog)
    .where(eq(ecsSopAccessLog.submissionId, sub.id))
    .orderBy(desc(ecsSopAccessLog.id))
    .limit(300);
  const users = await usersById(rows.map((r) => r.userId));
  res.json({
    entries: rows.map((r) => ({
      id: r.id,
      name: displayName(users.get(r.userId) ?? {}),
      action: r.action,
      at: r.at.toISOString(),
    })),
  });
});

/* ─── Actions ──────────────────────────────────────────────────────────── */

const actionBody = z.object({
  action: z.enum([
    "assign",
    "confirm_prepared",
    "submit",
    "resubmit",
    "forward",
    "return",
    "approve",
    "reject",
    "discard",
    "resubmit_linked",
  ]),
  lockVersion: z.number().int().positive(),
  comment: z.string().trim().max(2000).default(""),
  reviewerId: z.number().int().positive().optional(),
  approverId: z.number().int().positive().optional(),
});

async function checkSignatories(tx: Transaction, sub: Submission, reviewerId: number | null, approverId: number | null) {
  if (!reviewerId || !approverId)
    throw new PayrollError(400, "Select a Reviewer and an Approver.");
  if (reviewerId === sub.initiatorId || approverId === sub.initiatorId)
    throw new PayrollError(400, "The Initiator cannot review or approve their own submission.");
  if (reviewerId === approverId)
    throw new PayrollError(400, "The Reviewer and the Approver must be different people.");
  if (!(await eligibleSignatory(tx, reviewerId, "reviewer")))
    throw new PayrollError(400, "The selected Reviewer is not on HR's authorised Reviewer list.");
  if (!(await eligibleSignatory(tx, approverId, "approver")))
    throw new PayrollError(400, "The selected Approver is not on HR's authorised Approver list.");
}

router.post("/sop/submissions/:id/actions", async (req, res) => {
  const user = req.user!;
  const body = actionBody.parse(req.body);
  const subId = id(req.params.id);
  const outcome = await db.transaction(async (tx) => {
    await lockSop(tx);
    const sub = await lockSubmission(tx, subId, body.lockVersion);
    requireParty(sub, user);
    const you = partiesOf(sub, user.id);
    const version = await currentVersion(tx, sub);
    const [linked] = await tx
      .select({ id: ecsSopSubmissions.id })
      .from(ecsSopSubmissions)
      .where(eq(ecsSopSubmissions.linkedFromId, sub.id));
    const allowed = allowedActions(sub, you, !version.submittedAt, !!version.preparedAt, !!linked);
    if (!allowed.includes(body.action))
      throw new PayrollError(
        409,
        "That action is not available for you on this submission now. Reload it to see its current state.",
      );
    const touch = async (set: Partial<typeof ecsSopSubmissions.$inferInsert>) => {
      const [next] = await tx
        .update(ecsSopSubmissions)
        .set({ ...set, lockVersion: sub.lockVersion + 1, updatedAt: new Date() })
        .where(eq(ecsSopSubmissions.id, sub.id))
        .returning();
      return next;
    };
    let notice: SopNotice | null = null;
    let next: Submission = sub;
    let createdId: number | null = null;
    const codes = version.lines.map((l) => l.code);
    switch (body.action) {
      case "assign": {
        await checkSignatories(tx, sub, body.reviewerId ?? null, body.approverId ?? null);
        next = await touch({ reviewerId: body.reviewerId, approverId: body.approverId });
        const names = await usersById([body.reviewerId, body.approverId]);
        await event(
          tx,
          sub,
          version.version,
          user,
          "assigned",
          `Reviewer ${displayName(names.get(body.reviewerId!) ?? {})}; Approver ${displayName(names.get(body.approverId!) ?? {})}`,
        );
        break;
      }
      case "confirm_prepared": {
        await tx
          .update(ecsSopVersions)
          .set({ preparedBy: user.id, preparedAt: new Date() })
          .where(and(eq(ecsSopVersions.submissionId, sub.id), eq(ecsSopVersions.version, version.version)));
        next = await touch({});
        await event(tx, sub, version.version, user, "prepared_confirmed");
        break;
      }
      case "submit":
      case "resubmit": {
        await checkSignatories(tx, sub, sub.reviewerId, sub.approverId);
        let v = version;
        if (v.submittedAt) {
          // Returned with nothing changed: the resubmission is its own version.
          const [copy] = await tx
            .insert(ecsSopVersions)
            .values({
              submissionId: sub.id,
              version: v.version + 1,
              uploadId: v.uploadId,
              lines: v.lines,
              totals: v.totals,
              totalPax: v.totalPax,
              totalNettSen: v.totalNettSen,
              preparedBy: v.preparedBy,
              preparedAt: v.preparedAt,
            })
            .returning();
          v = copy;
        }
        if (!v.preparedAt) throw new PayrollError(409, "Confirm Prepared By before submitting.");
        const live = await codesInLiveSubmissions(tx, sub.period, sub.phase, sub.id);
        const clash = v.lines.find((l) => live.has(l.code));
        if (clash)
          throw new PayrollError(
            409,
            `${clash.code} ${clash.name} is already in ${live.get(clash.code)} for this month and phase.`,
          );
        await tx
          .update(ecsSopVersions)
          .set({ submittedAt: new Date(), reviewerId: sub.reviewerId, approverId: sub.approverId })
          .where(and(eq(ecsSopVersions.submissionId, sub.id), eq(ecsSopVersions.version, v.version)));
        next = await touch({ status: "pending_review", currentVersion: v.version });
        await event(tx, sub, v.version, user, body.action === "submit" ? "submitted" : "resubmitted", body.comment);
        notice = "submitted";
        break;
      }
      case "forward": {
        next = await touch({ status: "pending_approval" });
        await event(tx, sub, version.version, user, "forwarded", body.comment);
        await refreshWorkerMonths(tx, sub.period, codes);
        notice = "forwarded";
        break;
      }
      case "return": {
        if (body.comment.length < 3)
          throw new PayrollError(400, "Comments are mandatory when returning a submission.");
        next = await touch({ status: "returned" });
        await event(tx, sub, version.version, user, "returned", body.comment);
        notice = "returned";
        break;
      }
      case "approve": {
        next = await touch({ status: "approved" });
        await event(tx, sub, version.version, user, "approved", body.comment);
        await refreshWorkerMonths(tx, sub.period, codes);
        notice = "approved";
        break;
      }
      case "reject": {
        if (body.comment.length < 3)
          throw new PayrollError(400, "A reason is mandatory when rejecting a submission.");
        next = await touch({ status: "rejected" });
        await event(tx, sub, version.version, user, "rejected", body.comment);
        await refreshWorkerMonths(tx, sub.period, codes);
        notice = "rejected";
        break;
      }
      case "discard": {
        await event(tx, sub, version.version, user, "discarded", body.comment);
        await tx.delete(ecsSopSubmissions).where(eq(ecsSopSubmissions.id, sub.id));
        return { notice: null, sub: null, createdId: null, pax: version.totalPax };
      }
      case "resubmit_linked": {
        const year = Number(sub.period.slice(0, 4));
        const reference = sopReference(year, await nextReference(tx, year));
        const [fresh] = await tx
          .insert(ecsSopSubmissions)
          .values({
            reference,
            period: sub.period,
            phase: sub.phase,
            contractCode: sub.contractCode,
            contractName: sub.contractName,
            initiatorId: sub.initiatorId,
            reviewerId: sub.reviewerId,
            approverId: sub.approverId,
            linkedFromId: sub.id,
          })
          .returning();
        await tx.insert(ecsSopVersions).values({
          submissionId: fresh.id,
          version: 1,
          uploadId: version.uploadId,
          lines: version.lines,
          totals: version.totals,
          totalPax: version.totalPax,
          totalNettSen: version.totalNettSen,
        });
        await event(tx, fresh, 1, user, "created", `Linked resubmission of ${sub.reference}`);
        await event(tx, sub, version.version, user, "linked_resubmission", reference);
        next = await touch({});
        createdId = fresh.id;
        break;
      }
    }
    if (body.action === "approve") {
      const pdf = await (async () => {
        // Rendered from the committed state inside this transaction.
        const [row] = await tx
          .select({ v: ecsSopVersions, fileName: ecsSopUploads.fileName })
          .from(ecsSopVersions)
          .innerJoin(ecsSopUploads, eq(ecsSopUploads.id, ecsSopVersions.uploadId))
          .where(and(eq(ecsSopVersions.submissionId, sub.id), eq(ecsSopVersions.version, next.currentVersion)));
        const approvedAt = new Date();
        const signers = await signersOf(next, row.v);
        signers[2] = { ...signers[2], at: signers[2].at ?? approvedAt };
        const sig = await tx
          .select()
          .from(userSignaturesTable)
          .where(eq(userSignaturesTable.userId, user.id));
        if (!signers[2].signature && sig[0]) signers[2].signature = sig[0].image;
        const [linkedFrom] = next.linkedFromId
          ? await tx
              .select({ reference: ecsSopSubmissions.reference })
              .from(ecsSopSubmissions)
              .where(eq(ecsSopSubmissions.id, next.linkedFromId))
          : [];
        return ecsSopPdf({
          reference: next.reference,
          status: "approved",
          version: row.v.version,
          period: next.period,
          phase: next.phase as SopPhase,
          contractCode: next.contractCode,
          contractName: next.contractName,
          totalPax: row.v.totalPax,
          totalNettSen: row.v.totalNettSen,
          sourceFile: row.fileName,
          linkedFrom: linkedFrom?.reference ?? null,
          signers,
          generatedAt: approvedAt,
        });
      })();
      await tx.insert(ecsSopFinalPdfs).values({ submissionId: sub.id, content: pdf });
    }
    return { notice, sub: next, createdId, pax: version.totalPax };
  });
  if (outcome.notice && outcome.sub)
    void notifySop(outcome.sub, outcome.notice, appUrlFrom(req), body.comment, outcome.pax).catch(() => {});
  // Forward, approve and reject can queue worker months for Contract Management.
  kickOdosSync(["forward", "approve", "reject"].includes(body.action));
  res.json({ ok: true, id: outcome.createdId ?? outcome.sub?.id ?? null });
});

router.post("/sop/submissions/:id/replace", json({ limit: "40mb" }), async (req, res) => {
  const user = req.user!;
  const body = uploadBody.parse(req.body);
  const subId = id(req.params.id);
  await db.transaction(async (tx) => {
    await lockSop(tx);
    const sub = await lockSubmission(tx, subId, body.lockVersion);
    requireParty(sub, user);
    if (sub.initiatorId !== user.id || !["draft", "returned"].includes(sub.status))
      throw new PayrollError(409, "Only the Initiator can replace the file of a draft or returned submission.");
    if (body.phase !== sub.phase)
      throw new PayrollError(400, "Upload a file of the same phase as this submission.");
    const a = await analyze(tx, body, sub.id);
    if (a.period !== sub.period)
      throw new PayrollError(400, "The file is for a different payroll month.");
    const slice = a.slices.find((s) => s.contractCode === sub.contractCode);
    if (!slice || !slice.lines.length)
      throw new PayrollError(400, `The file has no workers for contract ${sub.contractCode}.`);
    const relevant = a.problems.filter(
      (p) => p.level === "error" && (!p.contractCode || p.contractCode === sub.contractCode),
    );
    if (relevant.length)
      throw new PayrollError(409, `Fix the file first: ${relevant[0].message}`);
    const uploadId = await storeUpload(tx, body, a, user);
    await registerPeople(tx, user, sub.period, [slice]);
    if (slice.odosLink && !slice.odosLink.saved)
      await saveContractLink(tx, user, slice.contractCode, slice.odosLink.contracts);
    const version = await currentVersion(tx, sub);
    const content = {
      uploadId,
      lines: slice.lines,
      totals: slice.totals,
      totalPax: slice.pax,
      totalNettSen: slice.nett,
      preparedBy: null,
      preparedAt: null,
    };
    let v = version.version;
    if (!version.submittedAt)
      await tx
        .update(ecsSopVersions)
        .set(content)
        .where(and(eq(ecsSopVersions.submissionId, sub.id), eq(ecsSopVersions.version, v)));
    else {
      v += 1;
      await tx.insert(ecsSopVersions).values({ submissionId: sub.id, version: v, ...content });
    }
    await tx
      .update(ecsSopSubmissions)
      .set({ currentVersion: v, lockVersion: sub.lockVersion + 1, updatedAt: new Date() })
      .where(eq(ecsSopSubmissions.id, sub.id));
    await event(tx, sub, v, user, "file_replaced", body.fileName);
  });
  kickOdosSync();
  res.json({ ok: true });
});

export default router;
