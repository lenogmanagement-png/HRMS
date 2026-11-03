// Run in Replit's Shell when a newly added Secret is unavailable to the agent.
import { mkdir, writeFile, chmod } from "node:fs/promises";
import path from "node:path";

const connection = process.env.LIVE_DATABASE_URL?.trim();
if (!connection) {
  throw new Error(
    "This Shell cannot see LIVE_DATABASE_URL yet. Open a new Replit Shell after saving the Secret, then run this command again.",
  );
}
const parsed = new URL(connection);
if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
  throw new Error("LIVE_DATABASE_URL must be a PostgreSQL connection string.");
}
const directory = path.resolve(".local/database-import");
await mkdir(directory, { recursive: true, mode: 0o700 });
await chmod(directory, 0o700);
const filename = path.join(directory, "live-database-url");
await writeFile(filename, connection, { mode: 0o600 });
await chmod(filename, 0o600);
console.log(
  "Live connection is available to the agent in a private, Git-ignored file. No database data has been changed.",
);
