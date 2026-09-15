import { defineConfig } from "drizzle-kit";
import path from "path";

// Same precedence as lib/db/src/env.ts, inlined rather than imported:
// drizzle-kit loads this config standalone, before the package is built.
// APP_DATABASE_URL wins because DATABASE_URL is reserved by Replit for its
// own managed Postgres and blocks deployment while a Secret of that name
// exists; DATABASE_URL stays as the fallback.
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  throw new Error(
    "No database connection string. Set APP_DATABASE_URL (preferred) or DATABASE_URL.",
  );
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: { url },
});
