import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-provider";
import { useTutorial } from "@/tutorial/tutorial-provider";
import { fetchFteAccess, openFteModule } from "@/lib/auth-api";

export function useFteAccess(open = false) {
  const { user } = useAuth();
  const { active } = useTutorial();
  const enabled = !!user && user.id > 0 && !active;
  const query = useQuery({
    queryKey: ["fte-access", user?.id, open],
    queryFn: open ? openFteModule : fetchFteAccess,
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const mode = enabled && !query.isError ? query.data?.mode : undefined;
  return {
    allowed: mode === "edit" || mode === "view",
    loading: query.isLoading,
    mode,
    workflow: mode ? query.data?.workflow : undefined,
  };
}
