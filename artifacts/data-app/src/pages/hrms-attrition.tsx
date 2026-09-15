import { UserMinus } from "lucide-react";
import { ExitRegister, ExitTile } from "@/components/hrms-exit-register";

/**
 * Resignations — the people the company lost.
 *
 * One of the two halves of the exit register; End of Contract
 * (`hrms-end-of-contract.tsx`) is the other, and between them they cover every
 * row with an exit date. The split is not cosmetic: attrition measures loss,
 * and a fixed-term contract reaching the date both sides signed up to is not a
 * loss. Counting them together made the rate jump every time a batch of ICS
 * contracts lapsed on schedule, which is exactly when it gets read.
 *
 * Exits recorded before `exit_type` existed land here, because the one exit
 * action at the time was this one.
 */
export default function HrmsAttritionPage() {
  return (
    <ExitRegister
      scope="resignation"
      title="Resigned & Attrition"
      icon={UserMinus}
      blurb="People who resigned or were let go — the exits that count against attrition. Contracts that simply ran their agreed course are on the End of Contract screen and are not counted here."
      emptyMessage="Nobody has resigned yet. Recording an exit from the Employee Directory adds them here."
      importTitle="Import Resignations"
      importDescription="One row per person who resigned. This records an exit against someone already in the directory — it does not create anyone, so a code that matches nobody is reported rather than adding a person by accident. Every row is filed as a resignation and counts towards attrition; use the End of Contract screen's import for contracts that ran their course."
      footnote="Average Tenure and the attrition rate here cover resignations only, and exclude interns."
      tiles={(s) => (
        <>
          <ExitTile
            label="Resignations"
            value={s?.attritionExits ?? 0}
            sub={`of ${s?.totalExits ?? 0} exits in total`}
            tone="text-rose-600"
          />
          <ExitTile
            label="Resigned, Last 12 Months"
            value={s?.attritionLast12Months ?? 0}
            sub={`of ${s?.exitsLast12Months ?? 0} exits in total`}
            tone="text-rose-600"
          />
          <ExitTile
            label="Attrition Rate"
            value={s?.attritionRate != null ? `${s.attritionRate}%` : "—"}
            sub="Last 12 months over current headcount"
            tone="text-amber-600"
          />
          <ExitTile
            label="Ended Their Tenure"
            value={s?.tenureEndExits ?? 0}
            sub="On the End of Contract screen"
          />
        </>
      )}
    />
  );
}
