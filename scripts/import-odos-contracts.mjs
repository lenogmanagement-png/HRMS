/** Import the ODOS contract/manpower CSV without changing people or receipts. */
import { createRequire } from "node:module";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { odosContractExportSchema } from "../lib/db/src/external-manpower.ts";
const root = path.resolve(import.meta.dirname, "..");
const dbRequire = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const appRequire = createRequire(
  new URL("../artifacts/data-app/package.json", import.meta.url),
);
const XLSX = appRequire("xlsx");
const filename = process.argv[2];
if (!filename)
  throw new Error("Usage: node scripts/import-odos-contracts.mjs <export.csv>");
const book = XLSX.readFile(filename, { type: "file", raw: true });
const input = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], {
  defval: "",
  raw: false,
});
const parsed = odosContractExportSchema.safeParse(input);
if (!parsed.success) {
  console.error("No contracts imported. Invalid CSV rows:");
  for (const issue of parsed.error.issues.slice(0, 20))
    console.error(`${issue.path.join(".")}: ${issue.message}`);
  process.exit(1);
}
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "Set APP_DATABASE_URL or DATABASE_URL for the destination database.",
  );
const client = new (dbRequire("pg").Client)({
  connectionString: url,
  connectionTimeoutMillis: 15000,
});
await client.connect();
try {
  await client.query("BEGIN");
  await client.query(
    "LOCK TABLE external_contracts, external_contract_placements IN SHARE ROW EXCLUSIVE MODE",
  );
  const old = {
    contracts: (
      await client.query("SELECT * FROM external_contracts ORDER BY id")
    ).rows,
    placements: (
      await client.query(
        "SELECT * FROM external_contract_placements ORDER BY contract_id, odos_manpower_id",
      )
    ).rows,
  };
  const directory = path.join(root, ".local/database-backups");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const backup = path.join(
    directory,
    `contracts-before-import-${new Date().toISOString().replaceAll(":", "-")}.json`,
  );
  await writeFile(backup, JSON.stringify(old), { mode: 0o600, flag: "wx" });
  await chmod(backup, 0o600);
  for (const contract of parsed.data) {
    await client.query(
      "INSERT INTO external_contracts(id,name) VALUES ($1,$2) ON CONFLICT(id) DO UPDATE SET name=excluded.name, updated_at=now()",
      [contract.id, contract.name],
    );
    await client.query(
      "DELETE FROM external_contract_placements WHERE contract_id=$1",
      [contract.id],
    );
    await client.query(
      "INSERT INTO external_contract_placements(contract_id,odos_manpower_id) SELECT $1,unnest($2::integer[])",
      [contract.id, contract.odosManpowerIds],
    );
  }
  const summary = (
    await client.query(
      `SELECT
    (SELECT count(*)::int FROM external_contracts WHERE id=ANY($1::integer[])) AS imported_contracts,
    (SELECT count(*)::int FROM external_contract_placements WHERE contract_id=ANY($1::integer[])) AS imported_placements,
    (SELECT count(*)::int FROM external_manpower m WHERE EXISTS(SELECT 1 FROM external_contract_placements p WHERE p.odos_manpower_id=ANY(m.odos_manpower_ids))) AS matched_people,
    (SELECT count(*)::int FROM external_manpower m WHERE NOT EXISTS(SELECT 1 FROM external_contract_placements p WHERE p.odos_manpower_id=ANY(m.odos_manpower_ids))) AS unassigned_people,
    (SELECT count(*)::int FROM external_contract_placements p WHERE p.contract_id=ANY($1::integer[]) AND NOT EXISTS(SELECT 1 FROM external_manpower m WHERE p.odos_manpower_id=ANY(m.odos_manpower_ids))) AS placements_not_in_hrms`,
      [parsed.data.map((c) => c.id)],
    )
  ).rows[0];
  await client.query("COMMIT");
  console.log(JSON.stringify(summary));
  console.log(
    "Contract names and assignments imported. Manpower records and monthly statuses are unchanged.",
  );
} catch (error) {
  await client.query("ROLLBACK");
  console.error("Contract import rolled back.");
  console.error(
    error.code ? `Database error code: ${error.code}` : error.message,
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
