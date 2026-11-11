import type { Request } from "express";
import { z } from "zod/v4";
/** Per-request delegation only; the authenticated session/user is never replaced. */
export type RecruitmentDelegation = { userId: number; reason: string };
const active = new WeakMap<Request, RecruitmentDelegation>();
export const recruitmentDelegate = (req: Request) => active.get(req);
export const recruitmentAdmin = (role: string) =>
  ["super_admin", "hr_super_admin"].includes(role);
export function parseRecruitmentDelegation(req: Request) {
  const target = req.get("X-Recruitment-Act-As"),
    rawReason = req.get("X-Recruitment-Reason");
  if (target === undefined && rawReason === undefined) return;
  if (!req.user || !recruitmentAdmin(req.user.role))
    throw Object.assign(
      new Error(
        "Recruitment admin edit mode requires Super Admin or HR Super Admin",
      ),
      { status: 403 },
    );
  let reason: string;
  try {
    reason = decodeURIComponent(rawReason ?? "");
  } catch {
    throw Object.assign(new Error("Invalid admin edit reason"), {
      status: 400,
    });
  }
  const p = z
    .object({
      userId: z.coerce.number().int().positive(),
      reason: z
        .string()
        .trim()
        .min(10, "Enter an admin edit reason of at least 10 characters")
        .max(1000),
    })
    .parse({ userId: target, reason });
  active.set(req, p);
  return p;
}
