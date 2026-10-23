import { useQuery } from "@tanstack/react-query";
import { getAnnualTraining } from "@/lib/hrms-api";

export function useAnnualTraining(
  year: number,
  departmentId: string,
  employmentType: string,
  gradeId: string,
  employmentStatus = "all",
) {
  return useQuery({
    queryKey: [
      "hrms-training-analytics",
      year,
      departmentId,
      employmentType,
      gradeId,
      employmentStatus,
    ],
    queryFn: ({ signal }) =>
      getAnnualTraining(
        year,
        {
          departmentId:
            departmentId === "all" ? undefined : Number(departmentId),
          employmentType: employmentType === "all" ? undefined : employmentType,
          gradeId: gradeId === "all" ? undefined : Number(gradeId),
          employmentStatus:
            employmentStatus === "Active" || employmentStatus === "Resigned"
              ? employmentStatus
              : undefined,
        },
        signal,
      ),
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: "always",
    staleTime: 0,
  });
}
