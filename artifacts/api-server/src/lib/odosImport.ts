import { sql } from "drizzle-orm";
import {
  db,
  externalManpowerTable as manpower,
  projectLocationsTable as locations,
} from "@workspace/db";
import {
  externalManpowerInputSchema,
  odosImportRecordSchema,
  type ExternalManpowerInput,
  type OdosImportResult,
} from "@workspace/db/external-manpower";
import { enqueueManpowerUpserts } from "./odosSync";

/* One-time copy of ODOS's existing manpower into HRMS, from the file ODOS
   exports (format agreed with ODOS; schema in @workspace/db/external-manpower).
   All or nothing: every record is checked first, and one bad record imports
   none. Records already linked to any of their ODOS placement ids are
   skipped, so uploading the same file twice is harmless. Each new person is
   queued for ODOS with those ids, which is how ODOS links them exactly. */

const INSERT_CHUNK = 500;
const MAX_LISTED_ERRORS = 20;

export class OdosImportError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
  }
}

type Prepared = {
  odosManpowerIds: number[];
  attachedTo: string | null;
  input: Omit<ExternalManpowerInput, "projectLocationId">;
};

function prepare(
  raw: unknown[],
  defaults: Pick<ExternalManpowerInput, "contractTerm" | "level">,
): Prepared[] {
  const problems: string[] = [];
  const seenIds = new Map<number, number>();
  const prepared: Prepared[] = [];
  raw.forEach((item, i) => {
    const label = `Record ${i + 1}${
      typeof (item as { name?: unknown })?.name === "string"
        ? ` (${(item as { name: string }).name})`
        : ""
    }`;
    const parsed = odosImportRecordSchema.safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      problems.push(`${label}: ${issue?.path.join(".") || "record"}: ${issue?.message}`);
      return;
    }
    const r = parsed.data;
    for (const id of r.odosManpowerIds) {
      const other = seenIds.get(id);
      if (other !== undefined)
        problems.push(`${label}: ODOS placement ${id} is also in record ${other + 1}.`);
      seenIds.set(id, i);
    }
    const checked = externalManpowerInputSchema.safeParse({
      name: r.name,
      projectLocationId: null,
      contractPic: r.contractPic,
      contractTerm: defaults.contractTerm,
      icNumber: r.icNumber,
      age: null,
      phone: r.phone,
      position: r.position,
      level: defaults.level,
      basicSalary: r.basicSalary,
      basicEpf: r.basicEpf,
      basicSocso: r.basicSocso,
      basicEis: r.basicEis,
      otherAllowances: r.otherAllowances,
      contractStartDate: r.contractStartDate,
      contractEndDate: r.contractEndDate,
      remark: r.remark,
    });
    if (!checked.success) {
      const issue = checked.error.issues[0];
      problems.push(`${label}: ${issue?.path.join(".") || "record"}: ${issue?.message}`);
      return;
    }
    const { projectLocationId: _none, ...input } = checked.data;
    prepared.push({ odosManpowerIds: r.odosManpowerIds, attachedTo: r.attachedTo, input });
  });
  if (problems.length) {
    const extra = problems.length - MAX_LISTED_ERRORS;
    throw new OdosImportError([
      ...problems.slice(0, MAX_LISTED_ERRORS),
      ...(extra > 0 ? [`…and ${extra} more.`] : []),
    ]);
  }
  return prepared;
}

export async function importOdosManpower(
  raw: unknown[],
  defaults: Pick<ExternalManpowerInput, "contractTerm" | "level">,
  userId: number,
): Promise<OdosImportResult> {
  const records = prepare(raw, defaults);
  return db.transaction(async (tx) => {
    // One import at a time, so two uploads can't both pass the "already
    // linked" check for the same placements.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('external_manpower_odos_import'))`);

    const allIds = records.flatMap((r) => r.odosManpowerIds);
    const linkedRows = await tx.execute<{ id: number }>(sql`
      SELECT DISTINCT unnest(odos_manpower_ids) AS id FROM external_manpower
      WHERE odos_manpower_ids && ${sql.raw(`ARRAY[${allIds.map(Number).join(",")}]::integer[]`)}`);
    const linked = new Set(linkedRows.rows.map((r) => Number(r.id)));
    const fresh = records.filter((r) => !r.odosManpowerIds.some((id) => linked.has(id)));

    // Project locations by name, ignoring case and surrounding spaces.
    const places = await tx.select().from(locations);
    const byName = new Map(places.map((l) => [l.name.trim().toLowerCase(), l.id]));
    const missing = new Map<string, string>();
    for (const r of fresh) {
      const key = r.attachedTo?.toLowerCase();
      if (key && !byName.has(key) && !missing.has(key)) missing.set(key, r.attachedTo!);
    }
    if (missing.size) {
      const created = await tx
        .insert(locations)
        .values([...missing.values()].map((name) => ({ name, remark: "From the ODOS import" })))
        .returning();
      for (const l of created) byName.set(l.name.trim().toLowerCase(), l.id);
    }

    const newIds: number[] = [];
    for (let i = 0; i < fresh.length; i += INSERT_CHUNK) {
      const rows = await tx
        .insert(manpower)
        .values(
          fresh.slice(i, i + INSERT_CHUNK).map((r) => ({
            ...r.input,
            projectLocationId: r.attachedTo ? byName.get(r.attachedTo.toLowerCase())! : null,
            basicSalary: r.input.basicSalary.toFixed(2),
            basicEpf: r.input.basicEpf.toFixed(2),
            basicSocso: r.input.basicSocso.toFixed(2),
            basicEis: r.input.basicEis.toFixed(2),
            otherAllowances: r.input.otherAllowances.toFixed(2),
            odosManpowerIds: r.odosManpowerIds,
            createdBy: userId,
            updatedBy: userId,
          })),
        )
        .returning({ id: manpower.id });
      newIds.push(...rows.map((r) => r.id));
    }
    await enqueueManpowerUpserts(tx, newIds);
    return {
      created: newIds.length,
      skipped: records.length - fresh.length,
      locationsCreated: missing.size,
    };
  });
}
