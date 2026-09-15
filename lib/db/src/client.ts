import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { resolveDatabaseUrl, MISSING_DATABASE_URL } from "./env";

const { Pool } = pg;

const connectionString = resolveDatabaseUrl();
if (!connectionString) {
  throw new Error(MISSING_DATABASE_URL);
}

export const pool = new Pool({ connectionString });
export const db = drizzle(pool, { schema });
