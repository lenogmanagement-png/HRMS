import * as XLSX from "xlsx";
import {
  MAX_FTE_FILE_BYTES,
  type FteCycleStatus,
  type FteDeptStatus,
  type FteDraft,
  type FteFigureSet,
  type FteImportProblem,
  type FteItem,
  type FteParts,
  type FteRoundRow,
  type FteSummary,
} from "@workspace/db/fte-ics";
import { FTE_PATH } from "@/hooks/use-fte-access";

/* FTE & ICS payroll. Server: api-server/src/routes/fteIcsPayroll.ts. */

export const fteApi = "/api/fte-ics";
export const fteKey = ["fte-ics"] as const;

export async function fteRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(fteApi + path, {
    method,
    credentials: "include",
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`);
  return data as T;
}

/* Links and navigation inside the module run under wouter's nested router
   (base /fte-ics), where a plain "/fte-ics/..." would become
   "/fte-ics/fte-ics/...". The "~" prefix makes them absolute. */
export const fteLink = (path = "") => `~${FTE_PATH}${path}`;
export const cycleHref = (id: number) => fteLink(`/cycles/${id}`);
export const reportUrl = (id: number, round?: number, download = false) =>
  `${fteApi}/cycles/${id}/report?${round ? `round=${round}&` : ""}${download ? "download=1" : ""}`;
export const deptReportUrl = (id: number, dept: string, download = false) =>
  `${fteApi}/cycles/${id}/departments/${dept}/report${download ? "?download=1" : ""}`;
export const fileUrl = (fileId: number) => `${fteApi}/files/${fileId}`;

/** Images for the department page's sign-off boxes (data: URLs). */
export interface DeptSignoff {
  version: number;
  chop: string | null;
  preparedPosition: string | null;
  reviewedPosition: string | null;
  preparedSignature: string | null;
  reviewedSignature: string | null;
}

export interface CycleListItem {
  id: number;
  reference: string;
  company: string;
  companyName: string;
  period: string;
  status: FteCycleStatus;
  round: number;
  updatedAt: string;
  departments: { key: string; status: FteDeptStatus }[];
  todo: string[];
}

export interface SentVersion {
  version: number;
  parts: FteParts;
  totals: FteSummary;
  submittedBy: string;
  submittedById: number;
  submittedAt: string;
  reviewer: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface DeptView {
  key: string;
  name: string;
  status: FteDeptStatus;
  lockVersion: number;
  version: number;
  reviewer: { id: number; name: string } | null;
  returnReason: string | null;
  returnedBy: "reviewer" | "ceo" | null;
  draft: FteDraft | null;
  draftTotals: FteSummary | null;
  sendProblems: string[];
  sent: SentVersion | null;
  history: {
    version: number;
    submittedBy: string;
    submittedAt: string;
    reviewer: string | null;
    reviewedAt: string | null;
    fileName: string | null;
    fileId: number | null;
  }[];
  actions: string[];
  signBlocked: string | null;
}

export interface CycleDetail {
  cycle: {
    id: number;
    reference: string;
    company: string;
    companyName: string;
    period: string;
    status: FteCycleStatus;
    round: number;
    lockVersion: number;
    createdAt: string;
    approvedAt: string | null;
  };
  you: { initiator: boolean; ceo: boolean; reviewerDepartments: string[]; canEdit: boolean };
  departments: DeptView[];
  ceo: { id: number | null; name: string | null; problem: string | null };
  rounds: {
    round: number;
    rows: FteRoundRow[];
    totals: FteSummary;
    sentAt: string;
    decision: "approved" | "rejected" | "recalled" | null;
    decidedBy: string | null;
    decidedAt: string | null;
    reason: string | null;
    returnedDepartments: string[] | null;
  }[];
  ceoActions: string[];
  /** "recall": the HR person who sent it may pull the report back from the CEO. Older answers lack it. */
  hrActions?: string[];
  ceoBlocked: string | null;
  events: { id: number; department: string | null; action: string; actorName: string; comment: string; at: string }[];
  staffNotes: Record<string, Record<string, string[]>>;
  notIncluded: number | null;
}

export interface ApprovedLine {
  id: number;
  cycleId: number;
  reference: string;
  company: string;
  period: string;
  department: string;
  code: string;
  name: string;
  figures: FteFigureSet;
  additionItems: FteItem[];
  deductionItems: FteItem[];
  approvedAt: string;
}

export type TrackerState = "paid" | "in_progress" | "not_included" | "not_in_directory";
export interface TrackerRow {
  key: string;
  employeeId: number | null;
  code: string;
  name: string;
  directoryType: string | null;
  directoryDepartment: string | null;
  payments: {
    cycleId: number;
    reference: string;
    company: string;
    companyName: string;
    department: string;
    departmentName: string;
    status: "approved" | "with_ceo" | "reviewed" | "with_reviewer" | "with_hr";
    nettSen: number;
  }[];
  state: TrackerState;
  notes: string[];
}

export interface UploadResult {
  problems: FteImportProblem[];
  lines: number;
}

/** Reads the Infotech Excel in the browser: the sheet with the payroll table, as rows of cells. */
export async function readFteExcel(file: File) {
  if (!file.size || file.size > MAX_FTE_FILE_BYTES) throw new Error("Choose a non-empty Excel file up to 10 MB.");
  if (!/\.(xlsx|xls)$/i.test(file.name))
    throw new Error("Choose the Infotech Monthly PayRoll Summary Excel file (.xlsx or .xls).");
  const buffer = await file.arrayBuffer();
  const book = XLSX.read(buffer, { type: "array" });
  const sheets = book.SheetNames.map((name) =>
    XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(book.Sheets[name], {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
    }),
  );
  const cells =
    sheets.find((rows) => rows.some((r) => r.some((c) => typeof c === "string" && /emp\.?\s*name/i.test(c)))) ??
    sheets[0] ??
    [];
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    fileName: file.name,
    fileBase64: btoa(binary),
    cells: cells.map((r) =>
      (r ?? []).map((c: unknown) =>
        c instanceof Date ? c.toISOString() : typeof c === "string" ? c.slice(0, 1000) : (c as number | boolean | null),
      ),
    ),
  };
}

export const myt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
