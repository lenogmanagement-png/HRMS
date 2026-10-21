import { useQuery } from "@tanstack/react-query";
import { getAnnualTraining } from "@/lib/hrms-api";

export function useAnnualTraining(
  year: number,
  departmentId: string,
  employmentType: string,
  gradeId: string,
) {
  return useQuery({
    queryKey: [
      "hrms-training-analytics",
      year,
      departmentId,
      employmentType,
      gradeId,
    ],
    queryFn: ({ signal }) =>
      getAnnualTraining(
        year,
        {
          departmentId:
            departmentId === "all" ? undefined : Number(departmentId),
          employmentType: employmentType === "all" ? undefined : employmentType,
          gradeId: gradeId === "all" ? undefined : Number(gradeId),
        },
        signal,
      ),
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: "always",
    staleTime: 0,
  });
}
