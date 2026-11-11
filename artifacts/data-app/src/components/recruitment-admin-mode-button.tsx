import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAuth } from "./auth-provider";
import { recruitmentApi } from "@/lib/recruitment-workflow-api";
import {
  useRecruitmentAdminMode,
  setRecruitmentAdminMode,
} from "@/lib/recruitment-admin-mode";
export default function RecruitmentAdminModeButton() {
  const { user } = useAuth(),
    [location] = useLocation(),
    qc = useQueryClient(),
    mode = useRecruitmentAdminMode();
  const [open, setOpen] = useState(false),
    [target, setTarget] = useState(""),
    [reason, setReason] = useState("");
  const eligible =
      !!user && ["super_admin", "hr_super_admin"].includes(user.role),
    inRecruitment = location === "/hrms/recruitment";
  const { data, error, isLoading } = useQuery({
    queryKey: ["rrf-admin-mode-users"],
    queryFn: () => recruitmentApi("/rrf-workflow/config"),
    enabled: open && eligible,
    staleTime: 0,
  });
  useEffect(() => {
    if (mode && (!eligible || mode.ownerId !== user?.id || !inRecruitment)) {
      setRecruitmentAdminMode(null);
      qc.removeQueries({ queryKey: ["rrf-flow"] });
      qc.invalidateQueries({ queryKey: ["rrf-config"] });
    }
  }, [eligible, user?.id, inRecruitment, mode, qc]);
  const reset = () => {
    setRecruitmentAdminMode(null);
    qc.invalidateQueries({ queryKey: ["rrf-flow"] });
    qc.invalidateQueries({ queryKey: ["rrf-config"] });
    setOpen(false);
  };
  if (!eligible || !inRecruitment) return null;
  return (
    <>
      <Button
        size="sm"
        variant={mode ? "default" : "outline"}
        className={
          mode ? "bg-amber-600 hover:bg-amber-700 text-white gap-1" : "gap-1"
        }
        onClick={() => {
          setTarget(mode ? String(mode.userId) : "");
          setReason(mode?.reason ?? "");
          setOpen(true);
        }}
        title={
          mode
            ? `Admin edit mode: acting for ${mode.name}`
            : "Enable recruitment admin edit mode"
        }
      >
        <ShieldCheck className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">
          {mode ? "Admin Edit Mode: ON" : "Super Admin Edit Mode"}
        </span>
        <span className="sm:hidden">{mode ? "Edit: ON" : "Edit mode"}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Recruitment admin edit mode</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Act on behalf of an assigned requester, HR officer, reviewer or
            C-Level within an existing RRF. Required stages and assignments
            still apply. Approvals show your name as the administrator who
            signed, the person represented, your reason and timestamp. Your
            login stays unchanged.
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error.message}
            </p>
          )}
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const person = data?.users.find(
                (u: any) => u.id === Number(target),
              );
              if (!person || !user) return;
              setRecruitmentAdminMode({
                ownerId: user.id,
                userId: person.id,
                name: person.name,
                reason: reason.trim(),
              });
              qc.invalidateQueries({ queryKey: ["rrf-config"] });
              qc.invalidateQueries({ queryKey: ["rrf-flow"] });
              setOpen(false);
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="recruitment-act-as">Act on behalf of</Label>
              <select
                id="recruitment-act-as"
                className="w-full rounded-md border p-2 bg-background text-sm"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
              >
                <option value="">Select an approved HRMS user…</option>
                {data?.users.map((u: any) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.position ? ` — ${u.position}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="recruitment-admin-reason">
                Reason for acting on their behalf
              </Label>
              <textarea
                id="recruitment-admin-reason"
                className="w-full rounded-md border p-2 bg-background text-sm"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                minLength={10}
                maxLength={1000}
                required
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Applies only to this recruitment area. Leaving recruitment or
              reloading the page disables the mode.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                disabled={
                  isLoading || !!error || !target || reason.trim().length < 10
                }
              >
                Enable admin edit mode
              </Button>
              {mode && (
                <Button type="button" variant="outline" onClick={reset}>
                  Disable admin edit mode
                </Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
