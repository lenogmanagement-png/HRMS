import { CalendarX2 } from "lucide-react";
import { ExitRegister, ExitTile } from "@/components/hrms-exit-register";

/**
 * Contracts that ran their agreed course.
 *
 * The other half of the exit register from Resigned & Attrition; between them
 * they cover every row with an exit date, and `employees.exit_type` is what
 * separates the two.
 *
 * These people are gone and out of headcount exactly as a resignation is —
 * which is why they need a list of their own rather than being invisible — but
 * the company did not lose anybody it was trying to keep, so nothing here
 * feeds the attrition rate. It is the register HR reads when they want to know
 * whose engagement has lapsed and who might be worth re-engaging, which is a
 * different question from "are we losing people".
 *
 * Reinstating works the same way it does on the other screen: a renewed
 * contract is a return, so clearing the exit puts them back in the active
 * directory and the employment period that closed stays closed.
 */
export default function HrmsEndOfContractPage() {
  return (
    <ExitRegister
      scope="end_of_tenure"
      title="End of Contract"
      icon={CalendarX2}
      blurb="People whose contract reached its agreed end and was not renewed. They are out of headcount like any other exit, but none of this counts as attrition — resignations are on the Resigned & Attrition screen."
      emptyMessage="No contracts have been recorded as ended yet. Use the End of Tenure action in the Employee Directory — the Record Exit button beside it files a resignation instead, which does count as attrition."
      importTitle="Import Contract Endings"
      importDescription="One row per person whose contract ran its course. This records an exit against someone already in the directory — it does not create anyone, so a code that matches nobody is reported rather than adding a person by accident. Every row is filed as an end of tenure and is kept out of the attrition rate; use the Resigned & Attrition screen's import for resignations."
      footnote="Nothing on this screen feeds the attrition rate. Average Tenure here is how long these engagements actually ran, interns excluded."
      tiles={(s) => (
        <>
          <ExitTile
            label="Contracts Ended"
            value={s?.tenureEndExits ?? 0}
            sub={`of ${s?.totalExits ?? 0} exits in total`}
            tone="text-amber-600"
          />
          <ExitTile
            label="Ended, Last 12 Months"
            value={s?.scopedLast12Months ?? 0}
            sub={`of ${s?.exitsLast12Months ?? 0} exits in total`}
            tone="text-amber-600"
          />
          {/* Named "Not counted as attrition" rather than showing a rate: a
              percentage here would be read as one, and there isn't one. */}
          <ExitTile
            label="Counted as Attrition"
            value="None"
            sub="A term ending is not a loss"
          />
          <ExitTile
            label="Resignations"
            value={s?.attritionExits ?? 0}
            sub="On the Resigned & Attrition screen"
          />
        </>
      )}
    />
  );
}
