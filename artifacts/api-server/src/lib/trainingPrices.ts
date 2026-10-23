import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@workspace/db";

/** Accept plain or grouped RM amounts, without rounding away invalid precision. */
export const trainingPriceInput = z
  .preprocess(
    (v) => (v === "" ? null : typeof v === "number" ? String(v) : v),
    z
      .string()
      .trim()
      .regex(
        /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/,
        "Enter a non-negative RM amount with up to two decimal places",
      )
      .refine(
        (v) => Number(v.replaceAll(",", "")) <= 999999999999.99,
        "Training price exceeds the supported amount",
      )
      .transform((v) => Number(v.replaceAll(",", "")).toFixed(2))
      .nullable(),
  )
  .optional();

export async function trainingPriceStorageReady(
  reader: Pick<typeof db, "execute">,
) {
  const result = await reader.execute(
    sql`SELECT to_regclass('hrms_training_record_prices') IS NOT NULL AS ready`,
  );
  return (result.rows[0] as { ready: boolean }).ready;
}
