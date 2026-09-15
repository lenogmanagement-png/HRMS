/**
 * The Postgres connection string, resolved from the first variable that is set.
 *
 * `APP_DATABASE_URL` comes first because `DATABASE_URL` is a name Replit
 * reserves for its own managed Postgres: while a Secret of that name exists,
 * Replit reports an "external database" conflict and blocks deployment. The
 * database this app actually uses is external and holds all of its data, so
 * the answer is to stop competing for the reserved name rather than to hand
 * the app an empty Replit database.
 *
 * `DATABASE_URL` stays as the fallback so local development, CI, and any
 * environment already configured the old way keep working untouched — set
 * either one and the app connects.
 */
export function resolveDatabaseUrl(): string | undefined {
  return process.env["APP_DATABASE_URL"] || process.env["DATABASE_URL"] || undefined;
}

/** The message every entry point shows when neither variable is set. */
export const MISSING_DATABASE_URL =
  "No database connection string. Set APP_DATABASE_URL (preferred — DATABASE_URL " +
  "is reserved by Replit for its own managed Postgres) or DATABASE_URL.";
