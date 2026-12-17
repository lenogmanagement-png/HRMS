import { stamp } from "./assets";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import {
  type Summary,
  type Batch,
  type Grant,
  permitted,
} from "../../lib/fteIcsPolicy";
import { summary, restrictHod, Denied, type Identity } from "../access";
import { type KeyService, seal, open } from "../envelope";
import { Invalid, payrollPdf, type Details } from "./pdf";

export type Connection = Awaited<ReturnType<typeof connect>>;
function connect() {
  return pool.connect();
}
export type Cycle = {
  id: string;
  month: string;
  company: string;
  previous: string | null;
  roster: number[];
  approver: number;
  owner_id: number;
  batch: string | null;
  status: "open" | "pending" | "approved" | "rejected";
  decided_at?: Date;
  reason: string | null;
};
export type Row = { s: Summary; d: Details; rev: number; current: boolean };
export type Actor = Grant & { name: string; position: string | null };
export type Ctx = { db: Connection; who: Identity; g: Actor; keys: KeyService };

export async function actor(db: Connection, who: Identity) {
  const {
    rows: [g],
  } = await db.query<Actor>(
    'SELECT * FROM fte_private.directory WHERE "userId"=$1',
    [who.actorId],
  );
  if (!g) throw new Denied();
  g.initiator = g.initiator && who.scope.role === "initiator";
  g.ceo = g.ceo && who.scope.role === "ceo";
  restrictHod(g, who.scope);
  if (!g.name || !(g.initiator || g.ceo || g.hod)) throw new Denied();
  return g;
}
export async function directory(db: Connection) {
  const { rows: people } = await db.query<Actor>(
    "SELECT * FROM fte_private.directory WHERE mode='edit' AND (hod OR ceo) ORDER BY name",
  );
  const { rows: departments } = await db.query<{ id: number; name: string }>(
    "SELECT * FROM fte_private.departments ORDER BY name",
  );
  return { people, departments };
}
export async function records(db: Connection, id: string) {
  const { rows } = await db.query(
    `SELECT s.state, f.details,f.revision,f.current_version FROM fte_private.forms f
 JOIN fte_private.summaries s USING(id,version) WHERE f.cycle_id=$1 ORDER BY f.department,f.version DESC`,
    [id],
  );
  return rows.map((r): Row => ({
    s: summary.parse(r.state),
    d: r.details,
    rev: r.revision,
    current: r.current_version,
  }));
}
export function batchFor(c: Cycle, rows: Row[]): Batch | undefined {
  if (!c.batch || c.status === "open") return;
  return {
    id: c.batch,
    month: c.month,
    status: c.status,
    approverId: c.approver,
    requiredDepartmentIds: c.roster,
    summaries: rows.filter((r) => r.current).map((r) => r.s),
  };
}
export async function persist(db: Connection, c: Cycle, r: Row) {
  const { s, d } = r;
  d.updatedAt = new Date().toISOString();
  await db.query(
    `INSERT INTO fte_private.summaries (id,version,state,cycle_id,batch_id) VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT(id,version) DO UPDATE SET state=excluded.state,batch_id=excluded.batch_id`,
    [s.id, s.version, s, c.id, c.batch],
  );
  const {
    rows: [row],
  } = await db.query(
    `INSERT INTO fte_private.forms (id,version,cycle_id,department,details) VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(id,version) DO UPDATE SET details=excluded.details, revision=fte_private.forms.revision+1 RETURNING revision`,
    [s.id, s.version, c.id, s.departmentId, d],
  );
  r.rev = row.revision;
}

export async function audit(ctx: Ctx, event: string, r?: Row, kind?: string) {
  await ctx.db.query(
    "INSERT INTO fte_private.audit(actor_id,event,summary_id,version,kind,fingerprint) VALUES($1,$2,$3,$4,$5,$6)",
    [ctx.g.userId, event, r?.s.id, r?.s.version, kind, ctx.who.fingerprint],
  );
}
export async function notify(
  db: Connection,
  c: Cycle,
  ids: number[],
  event: string,
  r?: Row,
) {
  for (const id of new Set(ids))
    await db.query(
      "INSERT INTO fte_private.notices(recipient,cycle_id,summary_id,event) VALUES($1,$2,$3,$4)",
      [id, c.id, r?.s.id, event],
    );
}

function binding(s: Summary, kind: string) {
  return Buffer.from(
    JSON.stringify([
      "fte-workflow/v1",
      s.id,
      s.version,
      s.month,
      s.departmentId,
      s.initiatorId,
      kind,
      kind === "source" ? s.sourceFileId : s.pdfId,
    ]),
  );
}
export async function storeSource(ctx: Ctx, r: Row, pdf: Buffer) {
  const { s } = r;
  const e = await seal(ctx.keys, pdf, binding(s, "source"));
  await ctx.db.query(
    `INSERT INTO fte_private.objects(file_id,summary_id,version,kind,uploader,ciphertext,nonce,tag,wrapped)
 VALUES ($1,$2,$3,'source',$4,$5,$6,$7,$8)`,
    [
      s.sourceFileId,
      s.id,
      s.version,
      ctx.g.userId,
      e.ciphertext,
      e.nonce,
      e.tag,
      e.wrapped,
    ],
  );
}
export async function render(ctx: Ctx, c: Cycle, r: Row, stage: string) {
  r.s.pdfId = randomUUID();
  await persist(ctx.db, c, r);
  const pdf = payrollPdf(r.s, r.d, await stamp(ctx, c.company, r.d.stampId));
  try {
    const e = await seal(ctx.keys, pdf, binding(r.s, "summary"));
    await ctx.db.query(
      `INSERT INTO fte_private.renditions(file_id,summary_id,version,stage,ciphertext,nonce,tag,wrapped)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        r.s.pdfId,
        r.s.id,
        r.s.version,
        stage,
        e.ciphertext,
        e.nonce,
        e.tag,
        e.wrapped,
      ],
    );
  } finally {
    pdf.fill(0);
  }
}
export async function readFileBytes(
  ctx: Ctx,
  r: Row,
  kind: "source" | "summary",
) {
  const { s } = r;
  const table = kind === "source" ? "objects" : "renditions";
  const {
    rows: [file],
  } = await ctx.db.query(
    `SELECT ciphertext,nonce,tag,wrapped FROM fte_private.${table} WHERE file_id=$1 AND summary_id=$2 AND version=$3`,
    [kind === "source" ? s.sourceFileId : s.pdfId, s.id, s.version],
  );
  if (!file) throw new Invalid("No file is available for this version.");
  return open(ctx.keys, file, binding(s, kind));
}
