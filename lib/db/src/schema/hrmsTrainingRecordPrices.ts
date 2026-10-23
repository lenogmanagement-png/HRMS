import { sql } from "drizzle-orm";
import {
  pgTable,
  integer,
  numeric,
  timestamp,
  check,
} from "drizzle-orm/pg-core";
import { hrmsTrainingRecordsTable } from "./hrmsTraining";

/** One optional price per individual record; session expenses stay on sessions. */
export const hrmsTrainingRecordPricesTable = pgTable(
  "hrms_training_record_prices",
  {
    recordId: integer("record_id")
      .primaryKey()
      .references(() => hrmsTrainingRecordsTable.id, { onDelete: "cascade" }),
    price: numeric("price", { precision: 14, scale: 2 }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("hrms_training_record_price_nonnegative", sql`${t.price} >= 0`),
  ],
);
