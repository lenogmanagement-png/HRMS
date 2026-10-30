/** Add clearly labeled fictional IC payroll without overwriting existing records.
 * node scripts/seed-ic-payroll.mjs [--dry-run]
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

if (process.env.NODE_ENV === "production") {
  throw new Error(
    "Dummy payroll is for development. Refusing NODE_ENV=production.",
  );
}
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--dry-run")) {
  throw new Error("Usage: node scripts/seed-ic-payroll.mjs [--dry-run]");
}
const dryRun = args.includes("--dry-run");
const dbRequire = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const apiRequire = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error("Set APP_DATABASE_URL or DATABASE_URL.");

// Use the same validation and calculations as real payroll entry.
const built = await apiRequire("esbuild").build({
  entryPoints: [
    fileURLToPath(
      new URL("../lib/db/src/freelance-payroll.ts", import.meta.url),
    ),
  ],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
});
const mod = { exports: {} };
new Function("require", "module", "exports", built.outputFiles[0].text)(
  dbRequire,
  mod,
  mod.exports,
);
const {
  manpowerInputSchema,
  categoryInputSchema,
  payrollInputSchema,
  calculatePayroll,
  roundMoney,
} = mod.exports;

const names = [
  ["Aina Rahman", "Technician"],
  ["Daniel Lim", "Site Supervisor"],
  ["Farah Osman", "Safety Coordinator"],
  ["Hafiz Zain", "Mechanical Fitter"],
  ["Kavitha Raj", "Document Controller"],
  ["Marcus Tan", "Electrician"],
  ["Nadia Ismail", "Project Coordinator"],
  ["Ravi Kumar", "Welder"],
  ["Siti Hanim", "QA Inspector"],
  ["Wei Jian", "Instrument Technician"],
  ["Yasmin Ali", "Training Facilitator"],
  ["Zul Arif", "Maintenance Planner"],
];
const refs = [
  {
    name: "DEMO IC - Plant Maintenance",
    department: "Operation",
    reference: "DEMO-MTCE-2026",
    pic: "Demo Operations PIC",
  },
  {
    name: "DEMO IC - Workshop Support",
    department: "Technical",
    reference: "DEMO-WORKSHOP-2026",
    pic: "Demo Technical PIC",
  },
  {
    name: "DEMO IC - Project Services",
    department: "Project",
    reference: "DEMO-PROJECT-2026",
    pic: "Demo Project PIC",
  },
];
const client = new (dbRequire("pg").Client)({
  connectionString: url,
  connectionTimeoutMillis: 10000,
});
await client.connect();
try {
  const ready = await client.query(
    "SELECT to_regclass('freelance_payroll') IS NOT NULL AS ready",
  );
  if (!ready.rows[0].ready)
    throw new Error("Run node scripts/migrate-freelance-payroll.mjs first.");
  await client.query("BEGIN");
  // Same lock as workbook imports; avoid duplicate directory entries on reruns.
  await client.query("SELECT pg_advisory_xact_lock(20261029, 1)");
  let contractorsAdded = 0,
    categoriesAdded = 0,
    entriesAdded = 0,
    entriesSkipped = 0;
  const categories = [];
  for (const ref of refs) {
    const input = categoryInputSchema.parse({
      name: ref.name,
      department: ref.department,
    });
    const added = await client.query(
      "INSERT INTO freelance_categories(name, department) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING RETURNING id",
      [input.name, input.department],
    );
    categoriesAdded += added.rowCount;
    const existing =
      added.rows[0] ||
      (
        await client.query(
          "SELECT id FROM freelance_categories WHERE name = $1",
          [ref.name],
        )
      ).rows[0];
    categories.push({ ...ref, id: existing.id });
  }
  for (const [index, [name, position]] of names.entries()) {
    const code = String(index + 1).padStart(3, "0");
    const person = manpowerInputSchema.parse({
      name: `DEMO - ${name}`,
      nric: `DEMO-IC-${code}`,
      bankName: "DEMO BANK (fictional)",
      bankAccount: `0000-DEMO-${code}`,
      position,
      remark:
        "DUMMY DATA - fictional contractor, identity and bank account. Not for real payment.",
    });
    let existing = (
      await client.query(
        "SELECT id FROM freelance_manpower WHERE nric = $1 ORDER BY id LIMIT 1",
        [person.nric],
      )
    ).rows[0];
    if (!existing) {
      existing = (
        await client.query(
          "INSERT INTO freelance_manpower(name, nric, bank_name, bank_account, position, remark) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
          [
            person.name,
            person.nric,
            person.bankName,
            person.bankAccount,
            person.position,
            person.remark,
          ],
        )
      ).rows[0];
      contractorsAdded++;
    }
    for (let month = 1; month <= 10; month++) {
      const category = categories[index % categories.length];
      const lumpSum = index % 4 === 3;
      const details = payrollInputSchema.parse({
        manpowerId: existing.id,
        categoryId: category.id,
        name: person.name,
        nric: person.nric,
        bankName: person.bankName,
        bankAccount: person.bankAccount,
        position: person.position,
        reference: category.reference,
        pic: category.pic,
        mode: lumpSum ? "lump_sum" : "hourly",
        rate: lumpSum ? 0 : 18 + index * 3,
        hours1: lumpSum ? 0 : 64 + ((month + index) % 5) * 8,
        hours15: lumpSum ? 0 : ((month + index) % 4) * 2,
        hours2: lumpSum ? 0 : (index + month) % 3,
        lumpSum: lumpSum ? 1500 + index * 125 + month * 25 : 0,
        adjustment: (month + index) % 4 === 0 ? -50 : 0,
        adjustment2: (month + index) % 3 === 0 ? 75 : 0,
        remark: `DUMMY DATA - not for real payment. ${lumpSum ? "Fixed project fee" : "Normal and overtime hours"}.${(month + index) % 4 === 0 ? " RM 50 deduction." : ""}${(month + index) % 3 === 0 ? " RM 75 allowance." : ""}`,
        year: 2026,
        month,
      });
      const amounts = calculatePayroll(details);
      const result = await client.query(
        `INSERT INTO freelance_payroll
          (manpower_id, category_id, category_name, details, year, subtotal, grand_total, source_key,
           approved_by_name, approved_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$11)
         ON CONFLICT (source_key) DO NOTHING RETURNING id`,
        [
          existing.id,
          category.id,
          category.name,
          JSON.stringify(details),
          details.year,
          amounts.subtotal.toFixed(2),
          amounts.grandTotal.toFixed(2),
          `demo:ic-payroll:v1:2026:${month}:${code}`,
          null, // Approval is recorded only on batch reports.
          null,
          `2026-${String(month).padStart(2, "0")}-24T09:00:00Z`,
        ],
      );
      if (result.rowCount) entriesAdded++;
      else entriesSkipped++;
    }
  }
  const {
    rows: [summary],
  } = await client.query(`
    SELECT count(*)::int AS entries, count(DISTINCT manpower_id)::int AS contractors,
      count(*) FILTER (WHERE batch_id IS NOT NULL)::int AS reported,
      count(*) FILTER (WHERE batch_id IS NULL)::int AS unreported,
      count(*) FILTER (WHERE b.approved_at IS NOT NULL)::int AS approved,
      count(*) FILTER (WHERE p.batch_id IS NOT NULL AND b.approved_at IS NULL)::int AS awaiting_batch_approval,
      sum(grand_total)::text AS total_rm
    FROM freelance_payroll p LEFT JOIN freelance_payroll_batches b ON b.id = p.batch_id
    WHERE p.source_key LIKE 'demo:ic-payroll:v1:%'
  `);
  if (summary.entries !== 120 || summary.contractors !== 12)
    throw new Error("Unexpected demo record count; rolling back.");
  await client.query(dryRun ? "ROLLBACK" : "COMMIT");
  console.log(
    dryRun ? "Dry run passed; no data saved." : "Dummy IC payroll saved.",
  );
  console.log(
    JSON.stringify(
      {
        contractorsAdded,
        categoriesAdded,
        entriesAdded,
        entriesSkipped,
        ...summary,
        total_rm: roundMoney(Number(summary.total_rm)).toFixed(2),
      },
      null,
      2,
    ),
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
