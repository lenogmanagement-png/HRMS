import { randomUUID } from "node:crypto";
import { jsPDF } from "jspdf";
import { open, seal } from "../envelope";
import { Denied } from "../access";
import { Invalid, departmentPage } from "./pdf";
import type { Command } from "./engine";
import { audit, type Ctx, type Cycle, type Row } from "./store";

export function manager({ who, g }: Ctx) {
  return (
    g.mode === "edit" &&
    g.initiator &&
    who.scope.role === "initiator" &&
    who.scope.manageStamps === true
  );
}
const binding = (...fields: unknown[]) =>
  Buffer.from(JSON.stringify(["fte-assets/v1", ...fields]));
export async function changeStamp(ctx: Ctx, input: Command) {
  if (!manager(ctx)) throw new Denied();
  const { company, x = 5, y = 1, size = 12, image } = input;
  const id = randomUUID();
  if (!image && !input.remove) throw new Invalid("Choose a company stamp PNG.");
  if (image) {
    const bytes = Buffer.from(image, "base64");
    try {
      if (
        bytes.length < 33 ||
        bytes.length > 262144 ||
        bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
        bytes.readUInt32BE(16) > 1600 ||
        bytes.readUInt32BE(20) > 1600
      )
        throw Error();
      new jsPDF().addImage(bytes, "PNG", 1, 1, 20, 10);
    } catch {
      throw new Invalid("Upload a PNG up to 256 KB and 1600 × 1600 pixels.");
    }
    const e = await seal(ctx.keys, bytes, binding(company, id, x, y, size));
    await ctx.db.query(
      "INSERT INTO fte_private.stamp_versions(id,company,actor,x,y,size,ciphertext,nonce,tag,wrapped) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [
        id,
        company,
        ctx.g.userId,
        x,
        y,
        size,
        e.ciphertext,
        e.nonce,
        e.tag,
        e.wrapped,
      ],
    );
  }
  await ctx.db.query(
    "UPDATE fte_private.stamp_master SET current_id=$2 WHERE company=$1",
    [company, image ? id : null],
  );
  await audit(
    ctx,
    image ? "stamp.upload" : "stamp.remove",
    undefined,
    company + " " + id,
  );
  return { id };
}
export async function stamp(ctx: Ctx, company: string, id?: string) {
  if (!id) return;
  const {
    rows: [v],
  } = await ctx.db.query(
    "SELECT * FROM fte_private.stamp_versions WHERE company=$1 AND id=$2",
    [company, id],
  );
  if (!v) throw new Denied();
  const { x, y, size } = v;
  const bytes = await open(ctx.keys, v, binding(company, id, x, y, size));
  return { bytes, x, y, size };
}
const packageKey = (c: Cycle) => binding(c.company, c.month, c.batch, c.status);
export async function compile(ctx: Ctx, c: Cycle, rows: Row[]) {
  const pdf = new jsPDF();
  pdf.setFontSize(17).text(c.company + " / " + c.month, 16, 23);
  pdf
    .setFontSize(11)
    .text(
      "CONFIDENTIAL   /   " +
        (c.status === "approved"
          ? "Fully approved"
          : c.status === "pending"
            ? "Pending CEO approval"
            : "Rejected"),
      16,
      34,
    );
  pdf.text("Batch " + c.batch, 16, 43);
  const total = rows.reduce((n, r) => n + r.d.cents!, 0);
  pdf.text(
    rows.length +
      " departments     " +
      rows.reduce((n, r) => n + r.d.pax!, 0) +
      " pax     Total nett wages RM " +
      (total / 100).toFixed(2),
    16,
    56,
  );
  if (c.status !== "pending")
    pdf
      .setFontSize(9)
      .text(
        "Decision by " +
          ctx.g.name.slice(0, 48) +
          " (user " +
          ctx.g.userId +
          ")  /  " +
          c.decided_at?.toISOString(),
        16,
        64,
      )
      .setFontSize(11);
  let y = 77;
  for (const { d } of rows) {
    if (!d.pax || d.company !== c.company || !d.stampId)
      throw new Invalid("Incomplete company payroll details.");
    if (y > 270) {
      pdf.addPage();
      y = 22;
    }
    pdf
      .text(d.department.slice(0, 40), 16, y)
      .text(d.pax + " pax", 115, y)
      .text("RM " + (d.cents! / 100).toFixed(2), 194, y, { align: "right" });
    pdf
      .setFontSize(9)
      .text(
        "Prepared by " +
          d.initiator.slice(0, 38) +
          "    /    HOD " +
          d.reviewer.slice(0, 38),
        16,
        y + 6,
      )
      .setFontSize(11);
    y += 17;
  }
  for (const { s, d } of rows) {
    pdf.addPage();
    departmentPage(pdf, s, d, await stamp(ctx, c.company, d.stampId));
  }
  const bytes = Buffer.from(pdf.output("arraybuffer"));
  try {
    const e = await seal(ctx.keys, bytes, packageKey(c));
    await ctx.db.query(
      "INSERT INTO fte_private.packages VALUES($1,$2,$3,$4,$5,$6)",
      [c.batch, c.status, e.ciphertext, e.nonce, e.tag, e.wrapped],
    );
  } finally {
    bytes.fill(0);
  }
}
export async function readPackage(ctx: Ctx, c: Cycle) {
  const {
    rows: [file],
  } = await ctx.db.query(
    "SELECT * FROM fte_private.packages WHERE batch=$1 AND stage=$2",
    [c.batch, c.status],
  );
  if (!file)
    throw new Invalid(
      "This archive predates consolidated PDFs. Open the individual summaries.",
    );
  return open(ctx.keys, file, packageKey(c));
}
