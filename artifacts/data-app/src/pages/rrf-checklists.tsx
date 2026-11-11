import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import { rrfApi, RrfForm } from "@/components/rrf-workflow-dialog";
export default function RrfChecklists() {
  const { data, error } = useQuery({
      queryKey: ["rrf-config"],
      queryFn: () => rrfApi("/config"),
    }),
    qc = useQueryClient(),
    canWrite = useCanWrite(),
    { toast } = useToast();
  const [classification, setClassification] = useState("FTE"),
    [items, setItems] = useState([
      { title: "", category: "HR", required: true, evidenceRequired: false },
    ]);
  const mutation = useMutation({
    mutationFn: ({ path, input }: { path: string; input: any }) =>
      rrfApi(path, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rrf-config"] });
      toast({ title: "Checklist configuration saved" });
    },
    onError: (e: Error) =>
      toast({
        title: "Could not save",
        description: e.message,
        variant: "destructive",
      }),
  });
  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      <div>
        <Link href="/hrms/recruitment" className="underline text-sm">
          Recruitment Requests
        </Link>
        <h1 className="text-2xl font-bold mt-2">Onboarding Checklists</h1>
        <p className="text-muted-foreground text-sm">
          Configure company checklists for FTE and ICS staff. Existing candidate
          checklists retain their original snapshot when a template changes.
        </p>
      </div>
      {error && <p role="alert">{error.message}</p>}
      <div className="flex gap-2">
        {[
          ["FTE", "Full Time Staff (FTE)"],
          ["ICS", "Internal Contract Staff (ICS)"],
        ].map(([v, label]) => (
          <Button
            key={v}
            variant={classification === v ? "default" : "outline"}
            onClick={() => setClassification(v)}
          >
            {label}
          </Button>
        ))}
      </div>
      {data && (
        <>
          <div className="space-y-3">
            {data.checklists
              .filter((t: any) => t.classification === classification)
              .map((t: any) => (
                <div key={t.id} className="border rounded-lg p-4 space-y-2">
                  <h2 className="font-semibold">
                    {t.name} ·{" "}
                    {
                      data.companies.find((c: any) => c.id === t.companyId)
                        ?.code
                    }{" "}
                    · {t.active ? "Active" : "Archived"}
                  </h2>
                  <ul className="list-disc pl-5 text-sm">
                    {t.items.map((i: any, n: number) => (
                      <li key={n}>
                        {i.category}: {i.title}
                        {i.required ? " (Required)" : ""}
                        {i.evidenceRequired ? " (Evidence required)" : ""}
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setItems(t.items)}>
                      Copy items to new checklist version
                    </Button>
                    {t.active && (
                      <Button
                        variant="outline"
                        disabled={!canWrite || mutation.isPending}
                        onClick={() =>
                          mutation.mutate({
                            path: `/checklists/${t.id}/archive`,
                            input: {},
                          })
                        }
                      >
                        Archive template
                      </Button>
                    )}
                  </div>
                </div>
              ))}
          </div>
          <section className="border rounded-lg p-5 space-y-4">
            <h2 className="font-semibold">New {classification} checklist</h2>
            <RrfForm
              fields={[
                { name: "name", label: "Checklist name / version" },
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
                  options: data.departments.map((d: any) => ({
                    id: d.id,
                    name: d.name,
                  })),
                  required: false,
                },
              ]}
              submit="Save new checklist"
              disabled={
                !canWrite ||
                mutation.isPending ||
                items.some((i) => !i.title.trim())
              }
              onSubmit={(p) =>
                mutation.mutate({
                  path: "/checklists",
                  input: {
                    ...p,
                    companyId: Number(p.companyId),
                    departmentId: p.departmentId
                      ? Number(p.departmentId)
                      : null,
                    classification,
                    items,
                  },
                })
              }
            />
            <div className="space-y-3">
              {items.map((item, n) => (
                <div
                  key={n}
                  className="border rounded p-3 grid gap-2 sm:grid-cols-2"
                >
                  <div>
                    <Label>Checklist item {n + 1}</Label>
                    <Input
                      aria-label={`Checklist item ${n + 1}`}
                      value={item.title}
                      onChange={(e) =>
                        setItems(
                          items.map((i, k) =>
                            k === n ? { ...i, title: e.target.value } : i,
                          ),
                        )
                      }
                    />
                  </div>
                  <div>
                    <Label>Category / department</Label>
                    <Input
                      value={item.category}
                      onChange={(e) =>
                        setItems(
                          items.map((i, k) =>
                            k === n ? { ...i, category: e.target.value } : i,
                          ),
                        )
                      }
                    />
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.required}
                      onChange={(e) =>
                        setItems(
                          items.map((i, k) =>
                            k === n ? { ...i, required: e.target.checked } : i,
                          ),
                        )
                      }
                    />
                    Required
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.evidenceRequired}
                      onChange={(e) =>
                        setItems(
                          items.map((i, k) =>
                            k === n
                              ? { ...i, evidenceRequired: e.target.checked }
                              : i,
                          ),
                        )
                      }
                    />
                    Completion evidence required
                  </label>
                  <Button
                    variant="outline"
                    disabled={items.length === 1}
                    onClick={() => setItems(items.filter((_, k) => k !== n))}
                  >
                    Remove item
                  </Button>
                </div>
              ))}
            </div>
            <Button
              variant="outline"
              onClick={() =>
                setItems([
                  ...items,
                  {
                    title: "",
                    category: "HR",
                    required: true,
                    evidenceRequired: false,
                  },
                ])
              }
            >
              Add checklist item
            </Button>
          </section>
        </>
      )}
    </div>
  );
}
