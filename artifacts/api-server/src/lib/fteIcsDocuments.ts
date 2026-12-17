import {
  permitted,
  type Batch,
  type Grant,
  type Summary,
} from "./fteIcsPolicy";

export type DocumentRequest = {
  actorId: number;
  grantRevision: number;
  summaryId: string;
  version: number;
  fileId: string;
  kind: "source" | "summary";
  action: "preview" | "download";
  batchId?: string;
};

// The adapter must verify fresh, independent recipient authorization and proof
// of key possession. Never accept a verified flag or a key from a profile.
export type RecipientAuthority = (
  request: Readonly<DocumentRequest>,
) => Promise<boolean>;

export async function documentAllowed(
  g: Grant,
  s: Summary,
  b: Batch | undefined,
  request: DocumentRequest,
  verify?: RecipientAuthority,
) {
  if (
    !verify ||
    !request.fileId ||
    request.actorId !== g.userId ||
    request.grantRevision !== g.revision ||
    request.summaryId !== s.id ||
    request.version !== s.version ||
    request.batchId !== b?.id ||
    (request.action !== "preview" && request.action !== "download") ||
    !permitted(g, request.action, s, b)
  )
    return false;
  if (request.kind === "source") {
    // Source reports are for the preparer and assigned department reviewer.
    if (
      request.action !== "preview" ||
      request.fileId !== s.sourceFileId ||
      !(
        (g.initiator && s.initiatorId === g.userId) ||
        (g.hod &&
          s.reviewerId === g.userId &&
          g.departmentIds.includes(s.departmentId))
      )
    )
      return false;
  } else if (request.kind !== "summary" || request.fileId !== s.pdfId)
    return false;
  try {
    return (await verify(Object.freeze({ ...request }))) === true;
  } catch {
    return false;
  }
}
