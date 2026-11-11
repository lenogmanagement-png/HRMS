import { useSyncExternalStore } from "react";
export type RecruitmentAdminMode = {
  ownerId: number;
  userId: number;
  name: string;
  reason: string;
};
let current: RecruitmentAdminMode | null = null;
const listeners = new Set<() => void>();
export const getRecruitmentAdminMode = () => current;
export function setRecruitmentAdminMode(value: RecruitmentAdminMode | null) {
  current = value;
  listeners.forEach((fn) => fn());
}
export function useRecruitmentAdminMode() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getRecruitmentAdminMode,
    () => null,
  );
}
/** Explicit headers are sent only by the seven-stage recruitment client. */
export function recruitmentAdminHeaders(): Record<string, string> {
  return current
    ? {
        "X-Recruitment-Act-As": String(current.userId),
        "X-Recruitment-Reason": encodeURIComponent(current.reason),
      }
    : {};
}
