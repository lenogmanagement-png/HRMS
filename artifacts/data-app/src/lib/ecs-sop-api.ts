import * as XLSX from "xlsx";
import { MAX_PAYROLL_FILE_BYTES } from "@workspace/db/ecs-payroll";
import type {
  CmStatus,
  Figures,
  LinkedContract,
  SopLine,
  SopPhase,
  SopProblem,
  SopStatus,
} from "@workspace/db/ecs-sop";
import { ecsApi, ecsKey, ecsRequest } from "./ecs-payroll-api";

/* ECS Payroll Review & Approval (SOP). Server: routes/ecsSop.ts. */

export const sopKey = [...ecsKey, "sop"] as const;
export const sopRequest = <T>(path: string, method = "GET", body?: unknown) =>
  ecsRequest<T>(`/sop${path}`, method, body);

export type Party = "initiator" | "reviewer" | "approver";
export type { LinkedContract };

/** Where a worker's Contract Management contract came from in the preview. */
export type ContractPickSource = "only" | "chosen" | "otherPhase" | "lastMonth";

export interface SopAccess {
  userId: number;
  operator: boolean;
  reviewer: boolean;
  approver: boolean;
}

export interface SopInbox {
  toReview: number;
  toApprove: number;
  returned: number;
  drafts: number;
}

export interface SopListItem {
  id: number;
  reference: string;
  period: string;
  phase: SopPhase;
  contractCode: string;
  contractName: string;
  status: SopStatus;
  version: number;
  initiator: string | null;
  reviewer: string | null;
  approver: string | null;
  pax: number;
  nettSen: number | null;
  you: Party[];
  canOpen: boolean;
  updatedAt: string;
}

export interface PersonMatch {
  code: string;
  name: string;
  kind: "known" | "suggested" | "new";
  manpowerId: number | null;
  manpowerName: string | null;
  candidates: { id: number; name: string }[];
  previousContract: string | null;
  previousCode: string | null;
  nettSen: number;
  /** The Contract Management contract this worker's month goes to. */
  odosContractId: number | null;
  contractFrom: ContractPickSource | null;
}

export interface OdosContractChoice {
  id: number;
  label: string;
  ctrNumber: string | null;
  client: string | null;
}

export interface OdosLink {
  /** Main one first. With more than one, each worker is given one of them. */
  contracts: LinkedContract[];
  saved: boolean;
}

export interface ContractLinkRow {
  contractCode: string;
  name: string;
  linked: LinkedContract[];
  updatedAt: string | null;
}

export interface ContractLinks {
  odosContracts: OdosContractChoice[] | null;
  problems: SopProblem[];
  contracts: ContractLinkRow[];
}

export interface UploadPreview {
  period: string | null;
  phase: SopPhase;
  reportDate: string | null;
  company: string | null;
  problems: SopProblem[];
  blocked: boolean;
  odosContracts: OdosContractChoice[] | null;
  contracts: {
    contractCode: string;
    contractName: string;
    ecsContractNumber: string;
    odosLink: OdosLink | null;
    pax: number;
    nettSen: number;
    problems: SopProblem[];
    people: PersonMatch[];
  }[];
}

export interface SopPerson {
  id: number;
  name: string;
}

export interface SopDetail {
  submission: {
    id: number;
    reference: string;
    period: string;
    phase: SopPhase;
    contractCode: string;
    contractName: string;
    status: SopStatus;
    currentVersion: number;
    lockVersion: number;
    createdAt: string;
    updatedAt: string;
    linkedFrom: { id: number; reference: string } | null;
    linkedTo: { id: number; reference: string; status: SopStatus }[];
  };
  parties: {
    initiator: SopPerson | null;
    reviewer: SopPerson | null;
    approver: SopPerson | null;
  };
  you: Party[];
  actions: string[];
  unsubmitted: boolean;
  current: {
    version: number;
    lines: SopLine[];
    totals: Figures;
    totalPax: number;
    totalNettSen: number;
    fileName: string;
    warnings: SopProblem[];
  };
  versions: {
    version: number;
    totalPax: number;
    totalNettSen: number;
    fileName: string;
    preparedBy: SopPerson | null;
    preparedAt: string | null;
    submittedAt: string | null;
  }[];
  signers: { role: string; name: string | null; at: string | null; signed: boolean }[];
  events: {
    id: number;
    version: number;
    action: string;
    actorName: string;
    comment: string;
    at: string;
  }[];
}

export interface Signatories {
  reviewers: SignatoryUser[];
  approvers: SignatoryUser[];
  candidates: SignatoryUser[];
}
export interface SignatoryUser {
  id: number;
  name: string;
  email: string;
  active: boolean;
}

export interface MonthPart {
  reference: string;
  status: SopStatus;
  id: number;
  contractCode: string;
}
export interface MonthRow {
  code: string;
  manpowerId: number;
  name: string;
  contractCode: string | null;
  basic: MonthPart | null;
  ot: MonthPart | null;
  cm: { status: CmStatus; updatedAt: string; delivered: boolean; error: string | null } | null;
}

export interface UploadPayload {
  fileName: string;
  fileBase64: string;
  phase: SopPhase;
  cells: (string | number | boolean | null)[][];
  matches?: Record<string, number | "new">;
  /** By contract code: the Contract Management contracts, main one first. */
  odosLinks?: Record<string, number[]>;
  /** By Infotech code: each worker's own contract, when a code has more than one. */
  workerContracts?: Record<string, number>;
  lockVersion?: number;
}

/** Reads an Infotech Excel file in the browser: the sheet with the payroll table, as rows of cells. */
export async function readInfotechFile(
  file: File,
  phase: SopPhase,
): Promise<UploadPayload> {
  if (!file.size || file.size > MAX_PAYROLL_FILE_BYTES)
    throw new Error("Choose a non-empty Excel file up to 10 MB.");
  if (!/\.(xlsx|xls)$/i.test(file.name))
    throw new Error("Choose the Infotech payroll summary Excel file (.xlsx or .xls).");
  const buffer = await file.arrayBuffer();
  const book = XLSX.read(buffer, { type: "array" });
  const sheets = book.SheetNames.map((name) =>
    XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(book.Sheets[name], {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    }),
  );
  const cells =
    sheets.find((rows) =>
      rows.some((r) =>
        r.some((c) => typeof c === "string" && /emp\.?\s*name/i.test(c)),
      ),
    ) ?? sheets[0] ?? [];
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    fileName: file.name,
    fileBase64: btoa(binary),
    phase,
    cells: cells.map((r) =>
      r.map((c: unknown) => (c instanceof Date ? c.toISOString() : (c as string | number | boolean | null))),
    ),
  };
}

export const sopPdfUrl = (id: number, download = false) =>
  `${ecsApi}/sop/submissions/${id}/pdf${download ? "?download=1" : ""}`;
export const sopSourceUrl = (id: number, version?: number) =>
  `${ecsApi}/sop/submissions/${id}/source${version ? `?version=${version}` : ""}`;
