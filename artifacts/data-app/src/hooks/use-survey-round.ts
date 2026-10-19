import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listSurveyRounds } from "@/lib/hrms-api";

/** Share round selection between the Dashboard tab and Employee Satisfaction. */
export function useSurveyRound() {
  const client = useQueryClient();
  const roundsQuery = useQuery({
    queryKey: ["hrms-survey-rounds"],
    queryFn: listSurveyRounds,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
  const { data: selectedId } = useQuery<number | null>({
    queryKey: ["hrms-survey-selection"],
    queryFn: () => null,
    initialData: null,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const rounds = roundsQuery.data;
  const current =
    rounds?.find((round) => round.id === selectedId) ??
    rounds?.[rounds.length - 1] ??
    null;
  const setSelectedId = (id: number) =>
    client.setQueryData(["hrms-survey-selection"], id);
  return { ...roundsQuery, rounds, current, setSelectedId };
}
