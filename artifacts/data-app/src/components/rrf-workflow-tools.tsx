import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import { recruitmentApi } from "@/lib/recruitment-workflow-api";
import { rrfApi, RrfForm } from "./rrf-workflow-dialog";
export default function RrfWorkflowTools({
  onOpen,
}: {
  onOpen: (id: number) => void;
}) {
  const { data } = useQuery({
      queryKey: ["rrf-config"],
      queryFn: () => rrfApi("/config"),
      retry: false,
    }),
    [panel, setPanel] = useState(""),
    qc = useQueryClient(),
    canWrite = useCanWrite(),
    { toast } = useToast();
  const mutation = useMutation({
    mutationFn: ({ path, p }: { path: string; p: any }) =>
      recruitmentApi(path, p),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rrf-config"] });
      toast({ title: "Recruitment assignment saved" });
    },
    onError: (e: Error) =>
      toast({
        title: "Could not save",
        description: e.message,
        variant: "destructive",
      }),
  });
  return (
    <>
      <Button variant="outline" onClick={() => setPanel("notifications")}>
        My recruitment actions{" "}
        {data?.notifications.filter((n: any) => !n.read).length ?? 0}
      </Button>
      <Link href="/hrms/recruitment/checklists">
        <Button variant="outline">Onboarding Checklists</Button>
      </Link>
      {data?.canAdminister && (
        <Button variant="outline" onClick={() => setPanel("setup")}>
          Recruitment Setup
        </Button>
      )}
      <Dialog open={!!panel} onOpenChange={(v) => !v && setPanel("")}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {panel === "setup"
                ? "Recruitment responsibilities & routing"
                : "My recruitment actions"}
            </DialogTitle>
          </DialogHeader>
          {panel === "setup" && data ? (
            <>
              <p className="text-sm text-muted-foreground">
                Assign Requester, HR and C-Level by legal entity and department.
                Existing management flags do not grant formal C-Level approval
                authority. Assign reviewers on each interview recommendation.
              </p>
              <RrfForm
                fields={[
                  { name: "userId", label: "User", options: data.users },
                  {
                    name: "companyId",
                    label: "Company",
                    options: data.companies.map((c: any) => ({
                      id: c.id,
                      name: c.name,
                    })),
                  },
                  {
                    name: "departmentId",
                    label: "Department (blank = company-wide)",
                    required: false,
                    options: data.departments.map((d: any) => ({
                      id: d.id,
                      name: d.name,
                    })),
                  },
                  {
                    name: "responsibility",
                    label: "Responsibility",
                    options: [
                      { id: "requester", name: "Requester" },
                      { id: "c_level", name: "C-Level" },
                      { id: "hr", name: "HR" },
                      { id: "administrator", name: "Workflow Administrator" },
                    ],
                  },
                  {
                    name: "sensitive",
                    label: "Identity / medical document access",
                    options: [
                      { id: "false", name: "No" },
                      {
                        id: "true",
                        name: "Yes — explicitly authorised HR / C-Level",
                      },
                    ],
                  },
                ]}
                submit="Assign responsibility"
                disabled={!canWrite || mutation.isPending}
                onSubmit={(p) =>
                  mutation.mutate({
                    path: "/workflow/assignments",
                    p: {
                      ...p,
                      userId: Number(p.userId),
                      companyId: Number(p.companyId),
                      departmentId: p.departmentId
                        ? Number(p.departmentId)
                        : null,
                      sensitive: p.sensitive === "true",
                      active: true,
                    },
                  })
                }
              />
              <div className="space-y-2">
                {data.assignments.map((g: any) => (
                  <div
                    key={g.id}
                    className="text-sm border rounded p-2 flex gap-3 justify-between"
                  >
                    <span>
                      {data.users.find((u: any) => u.id === g.userId)?.name} ·{" "}
                      {
                        data.companies.find((c: any) => c.id === g.companyId)
                          ?.code
                      }{" "}
                      ·{" "}
                      {data.departments.find(
                        (d: any) => d.id === g.departmentId,
                      )?.name ?? "All departments"}{" "}
                      · {g.responsibility}
                      {g.sensitive ? " · Sensitive access" : ""}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canWrite || mutation.isPending}
                      onClick={() =>
                        mutation.mutate({
                          path: `/workflow/assignments/${g.id}/revoke`,
                          p: {},
                        })
                      }
                    >
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {data?.notifications.length === 0 && (
                <p>No recruitment notifications.</p>
              )}
              {data?.notifications.map((n: any) => (
                <button
                  key={n.id}
                  disabled={!n.rrfId}
                  className="w-full text-left border p-3 rounded text-sm"
                  onClick={() => {
                    void rrfApi(`/notifications/${n.id}/read`, {}).then(() =>
                      qc.invalidateQueries({ queryKey: ["rrf-config"] }),
                    );
                    setPanel("");
                    onOpen(n.rrfId);
                  }}
                >
                  {!n.read ? "● " : ""}
                  {n.message}
                  <span className="block text-xs text-muted-foreground">
                    {new Date(n.createdAt).toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
