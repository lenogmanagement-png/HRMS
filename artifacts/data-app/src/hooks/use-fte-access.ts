import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-provider";
import { useTutorial } from "@/tutorial/tutorial-provider";
import { AuthApiError, fetchFteAccess, openFteModule } from "@/lib/auth-api";

export const FTE_PATH = "/fte-ics";

export function useFteAccess(open = false) {
  const { user } = useAuth();
  const { active } = useTutorial();
  // During a lesson the tutorial's sandbox answers: closed in most lessons,
  // and the role the lesson teaches in the FTE & ICS ones.
  const enabled = !!user && user.id > 0;
  const query = useQuery({
    queryKey: ["fte-access", user?.id, open, active],
    queryFn: open ? openFteModule : fetchFteAccess,
    enabled,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const mode = enabled && !query.isError ? query.data?.mode : undefined;
  return {
    allowed: mode === "edit" || mode === "view",
    loading: query.isLoading,
    unavailable:
      enabled &&
      query.isError &&
      !(
        query.error instanceof AuthApiError &&
        [401, 403].includes(query.error.status)
      ),
    mode,
    workflow: mode ? query.data?.workflow : undefined,
  };
}
