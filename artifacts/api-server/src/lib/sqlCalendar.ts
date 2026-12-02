import { sql } from "drizzle-orm";
import { BUSINESS_TIME_ZONE } from "@workspace/db/calendar";

/**
 * Today's date in Malaysia, for use inside SQL in place of CURRENT_DATE.
 *
 * CURRENT_DATE follows the database session's time zone, which on a hosted
 * Postgres is UTC. Before 8 AM in Malaysia that is still yesterday, so
 * windows such as "exits in the last 12 months" or "deadline has passed"
 * were a day behind. This reads the clock in Malaysia time instead.
 *
 * Deliberately not done by changing the connection's time zone: 36 columns
 * are `timestamp without time zone` and filled by now(), so that would change
 * what new rows store. This only affects reads.
 */
export const SQL_TODAY = sql.raw(
  `((now() AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date)`,
);
