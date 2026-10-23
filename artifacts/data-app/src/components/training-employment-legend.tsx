import { useIsDark, tooltipStyle } from "@/lib/chart-palette";

export function useTrainingEmploymentColors() {
  const dark = useIsDark();
  return {
    active: dark ? "#4ade80" : "#15803d",
    resigned: dark ? "#fb923c" : "#c2410c",
  };
}
export function TrainingEmploymentLegend() {
  return (
    <div
      aria-label="Training employment status legend"
      className="flex flex-wrap gap-4 text-xs"
    >
      <span className="flex items-center gap-1.5">
        <i aria-hidden className="w-3 h-3 bg-green-700 dark:bg-green-400" />
        Active employees
      </span>
      <span className="flex items-center gap-1.5">
        <i aria-hidden className="w-3 h-3 bg-orange-700 dark:bg-orange-400" />
        Resigned employees
      </span>
    </div>
  );
}
export function TrainingContributionsTooltip({
  active,
  label,
  payload,
}: {
  active?: boolean;
  label?: string | number;
  payload?: readonly {
    payload?: {
      activeTrainingHours?: number;
      resignedTrainingHours?: number;
      activeTrainingEmployees?: number;
      resignedTrainingEmployees?: number;
      eligibleEmployees?: number;
      employeesNotTrained?: number;
      requiredHours?: number | null;
    };
  }[];
}) {
  const d = payload?.[0]?.payload;
  if (!active || !d) return null;
  return (
    <div
      style={tooltipStyle}
      className="text-foreground text-xs space-y-1"
      role="status"
    >
      <p className="font-semibold">{label}</p>
      <p>
        Active: {d.activeTrainingEmployees ?? 0} trained employees ·{" "}
        {d.activeTrainingHours ?? 0} completed hours
      </p>
      <p>
        Resigned: {d.resignedTrainingEmployees ?? 0} trained employees ·{" "}
        {d.resignedTrainingHours ?? 0} completed hours
      </p>
      {d.eligibleEmployees !== undefined && (
        <p>
          Active eligible workforce: {d.eligibleEmployees} ·{" "}
          {d.employeesNotTrained} with no completed hours
        </p>
      )}
      {d.requiredHours !== undefined && (
        <p>Active required hours: {d.requiredHours ?? "Target not set"}</p>
      )}
    </div>
  );
}
