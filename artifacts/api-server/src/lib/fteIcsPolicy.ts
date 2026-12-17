import type { ftePermissions } from "@workspace/db";

export type Grant = Omit<typeof ftePermissions.$inferSelect, "departmentId"> & {
  departmentIds: number[];
};
export type Action =
  | "create"
  | "upload"
  | "edit"
  | "correct"
  | "confirm"
  | "submit"
  | "resubmit"
  | "view"
  | "preview"
  | "download"
  | "audit"
  | "forward"
  | "return"
  | "sign"
  | "approve"
  | "reject"
  | "restart";

// Server projections only. Sign-offs refer to the exact immutable document version.
type SignOff = { userId: number; version: number; at: Date };
export type Summary = {
  id: string;
  month: string;
  departmentId: number;
  initiatorId: number;
  reviewerId: number;
  version: number;
  sourceFileId: string;
  pdfId: string;
  // Includes source readability, required fields, totals and duplicate checks.
  validated: boolean;
  archivedAt?: Date;
  prepared: SignOff | null;
  reviewed: SignOff | null;
  signed: SignOff | null;
  // The prior frozen version is retained separately when a correction is drafted.
  returnedFrom?: { version: number; reviewerId: number; reassignedTo?: number };
  status:
    "draft" | "submitted" | "returned" | "reviewed" | "approved" | "rejected";
};
export type Batch = {
  id: string;
  month: string;
  status: "pending" | "approved" | "rejected";
  approverId: number;
  requiredDepartmentIds: number[];
  summaries: Summary[];
};

function signedBy(mark: SignOff | null, s: Summary, id: number) {
  return (
    mark?.userId === id &&
    mark.version === s.version &&
    mark.at instanceof Date &&
    Number.isFinite(mark.at.getTime())
  );
}
function valid(s: Summary) {
  return (
    s.validated &&
    !!s.sourceFileId &&
    !!s.pdfId &&
    s.pdfId !== s.sourceFileId &&
    !!s.id &&
    s.version > 0 &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(s.month) &&
    s.departmentId > 0 &&
    s.reviewerId > 0 &&
    s.initiatorId > 0 &&
    s.reviewerId !== s.initiatorId
  );
}
function prepared(s: Summary) {
  return valid(s) && signedBy(s.prepared, s, s.initiatorId);
}
function complete(b: Batch) {
  const roster = new Set(b.requiredDepartmentIds);
  const members = b.summaries;
  return (
    !!b.id &&
    ["pending", "approved", "rejected"].includes(b.status) &&
    b.approverId > 0 &&
    roster.size > 0 &&
    roster.size === b.requiredDepartmentIds.length &&
    roster.size === members.length &&
    new Set(members.map((s) => s.id)).size === members.length &&
    new Set(members.map((s) => s.pdfId)).size === members.length &&
    members.every(
      (s) =>
        s.month === b.month &&
        (b.status !== "approved" ||
          (s.archivedAt instanceof Date &&
            !!s.signed &&
            s.archivedAt >= s.signed.at)) &&
        roster.delete(s.departmentId) &&
        b.approverId !== s.initiatorId &&
        b.approverId !== s.reviewerId &&
        prepared(s) &&
        signedBy(s.reviewed, s, s.reviewerId) &&
        s.reviewed!.at >= s.prepared!.at &&
        s.status === (b.status === "pending" ? "reviewed" : b.status) &&
        (s.signed === null
          ? b.status !== "approved"
          : signedBy(s.signed, s, b.approverId) &&
            s.signed.at >= s.reviewed!.at),
    )
  );
}

// A workflow decision alone never authorizes release of document bytes or keys.
export function permitted(
  g: Grant,
  action: Action,
  s?: Summary,
  b?: Batch,
  reason?: string,
): boolean {
  const read =
    action === "view" ||
    action === "preview" ||
    action === "download" ||
    action === "audit";
  if (g.userId <= 0 || (g.mode !== "edit" && !(read && g.mode === "view")))
    return false;
  if (action === "create") return g.initiator && !s && !b;
  if (b && (!complete(b) || (s && !b.summaries.includes(s)))) return false;
  if (action === "restart")
    return (
      !s &&
      g.initiator &&
      b?.status === "rejected" &&
      b.summaries.some((x) => x.initiatorId === g.userId)
    );
  const ceo = b && g.ceo && b.approverId === g.userId;
  if (!s) {
    if (!b || !ceo) return false;
    if (action === "view") return true;
    if (b.status !== "pending") return false;
    if (action === "reject") return !!reason?.trim();
    return action === "approve" && b.summaries.every((x) => x.signed !== null);
  }
  const mine = g.initiator && s.initiatorId === g.userId;
  const reviewer =
    g.hod &&
    g.departmentIds.includes(s.departmentId) &&
    g.userId === s.reviewerId &&
    g.userId !== s.initiatorId;
  if (read) {
    if (
      (action === "download" ||
        action === "audit" ||
        s.status === "approved") &&
      b?.status !== "approved"
    )
      return false;
    return !!ceo || mine || (reviewer && s.status !== "draft" && prepared(s));
  }
  if (b)
    return (
      !!ceo && b.status === "pending" && action === "sign" && s.signed === null
    );
  if (s.status === "submitted" && reviewer && prepared(s))
    return action === "forward" || (action === "return" && !!reason?.trim());
  if (action === "correct")
    return mine && s.status === "returned" && prepared(s);
  if (!mine || s.status !== "draft" || s.reviewed || s.signed) return false;
  const previous = s.returnedFrom;
  if (
    previous &&
    (s.version <= previous.version ||
      s.reviewerId !== (previous.reassignedTo ?? previous.reviewerId))
  )
    return false;
  if (action === "confirm") return valid(s);
  if (action === "submit" || action === "resubmit")
    return prepared(s) && (action === "resubmit") === !!previous;
  return action === "upload" || action === "edit";
}

// The calling transaction persists the outcome alongside the audit event.
// No action updates the bytes or sign-offs of a frozen version in place.
export function decision(
  g: Grant,
  action: "correct" | "return" | "forward" | "approve" | "reject" | "restart",
  s?: Summary,
  b?: Batch,
  reason?: string,
) {
  if (!permitted(g, action, s, b, reason)) return null;
  switch (action) {
    case "correct":
      return {
        status: "draft",
        summaryId: s!.id,
        version: s!.version + 1,
        returnedFrom: { version: s!.version, reviewerId: s!.reviewerId },
        prepared: null,
        validated: false,
      };
    case "return":
      return {
        status: "returned",
        summaryId: s!.id,
        version: s!.version,
        to: s!.initiatorId,
        comment: reason!.trim(),
      };
    case "forward":
      return {
        status: "reviewed",
        summaryId: s!.id,
        version: s!.version,
        reviewerId: g.userId,
      };
    case "reject":
      return {
        status: "rejected",
        batchId: b!.id,
        closed: true,
        reason: reason!.trim(),
      };
    case "restart":
      return { status: "draft", previousBatchId: b!.id, month: b!.month };
    case "approve":
      return {
        status: "approved",
        batchId: b!.id,
        archive: b!.summaries.map((x) => x.pdfId),
      };
  }
}

// Enforce uniqueness of this key in the costing transaction, across retries.
export function costingKey(b: Batch, s: Summary) {
  return b.status === "approved" && complete(b) && b.summaries.includes(s)
    ? JSON.stringify([b.id, s.id, s.version])
    : null;
}
