import { QueryClient } from "@tanstack/react-query";

// One client shared by the provider and successful HRMS mutation invalidation.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});
