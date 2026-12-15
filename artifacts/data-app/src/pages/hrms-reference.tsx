import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Settings2, Upload, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth-provider";
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import {
  canImportHrms,
  makeLookup,
  DEPARTMENT_IMPORT_COLUMNS,
  SUB_DEPARTMENT_IMPORT_COLUMNS,
  GRADE_IMPORT_COLUMNS,
} from "@/lib/hrms-import-columns";
import {
  listDepartments,
  listEmployees,
  listSubDepartments,
  listGrades,
  createDepartment,
  updateDepartment,
  createSubDepartment,
  updateSubDepartment,
  createGrade,
  updateGrade,
  GRADE_LEVELS,
} from "@/lib/hrms-api";
import {
  listCompanies,
  createCompany,
  updateCompany,
  deleteCompany,
} from "@/lib/companies-api";

/**
 * Departments, sub-departments and grades — the HRMS reference lists.
 *
 * These were always tables rather than hardcoded unions so HR could change
 * them without a code change. They started life buried in a dialog on the
 * employee directory, which made setting them up feel like a detour from
 * adding an employee when it is really the step before it. As its own screen
 * the ordering is the obvious one: build the lists, then key in the people.
 */
export default function HrmsReferencePage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const mayImport = canImportHrms(user?.role);
  const [newDept, setNewDept] = useState("");
  const [newGrade, setNewGrade] = useState("");
  const [newGradeLevel, setNewGradeLevel] = useState("");
  const [newSubDeptName, setNewSubDeptName] = useState("");
  const [newSubDeptParent, setNewSubDeptParent] = useState("");
  const [newCompany, setNewCompany] = useState({
    name: "",
    code: "",
    registrationNo: "",
  });
  const [importOpen, setImportOpen] = useState<
    null | "departments" | "subDepartments" | "grades"
  >(null);

  const { data: departments } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });
  // Senior leaders (G1 to G4) a department can report to on the chart.
  const { data: employees } = useQuery({
    queryKey: ["hrms-employees"],
    queryFn: () => listEmployees(),
  });
  const leaders = useMemo(
    () =>
      (employees ?? [])
        .filter((e) => {
          const m = /^G(\d+)$/i.exec(e.gradeCode ?? "");
          return m && Number(m[1]) <= 4;
        })
        .sort(
          (a, b) =>
            (a.gradeCode ?? "").localeCompare(b.gradeCode ?? "", undefined, {
              numeric: true,
            }) || a.fullName.localeCompare(b.fullName),
        ),
    [employees],
  );
  const { data: subDepartments } = useQuery({
    queryKey: ["hrms-sub-departments"],
    queryFn: () => listSubDepartments(),
  });
  const { data: grades } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
  });
  // Retired entities included: this is the screen that has to show one in
  // order to bring it back. Its own key, since the pickers elsewhere cache
  // the active-only list under ["companies"] — and invalidating that prefix
  // refreshes both.
  const { data: companies } = useQuery({
    queryKey: ["companies", "all"],
    queryFn: () => listCompanies(true),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["hrms-departments"] });
    qc.invalidateQueries({ queryKey: ["hrms-sub-departments"] });
    qc.invalidateQueries({ queryKey: ["hrms-grades"] });
    // Employee rows carry the joined department, team and grade names.
    qc.invalidateQueries({ queryKey: ["hrms-employees"] });
    qc.invalidateQueries({ queryKey: ["companies"] });
    // Recruitment rows carry the joined company name and code, so a rename
    // here has to reach the list that displays it.
    qc.invalidateQueries({ queryKey: ["hrms-rrf"] });
  };

  const deptLookup = useMemo(
    () => makeLookup(departments, (d) => [d.name], "Department"),
    [departments],
  );
  const fail = (e: Error) =>
    toast({ title: "Could not save", description: e.message, variant: "destructive" });

  const addDept = useMutation({
    mutationFn: () =>
      createDepartment({
        name: newDept.trim(),
        sortOrder: (departments?.length ?? 0) + 1,
      }),
    onSuccess: () => {
      setNewDept("");
      refresh();
    },
    onError: fail,
  });
  const editDept = useMutation({
    mutationFn: ({ id, input }: { id: number; input: Record<string, unknown> }) =>
      updateDepartment(id, input),
    onSuccess: refresh,
    onError: fail,
  });
  const addSubDept = useMutation({
    mutationFn: () =>
      createSubDepartment({
        departmentId: Number(newSubDeptParent),
        name: newSubDeptName.trim(),
        sortOrder:
          (subDepartments ?? []).filter(
            (sd) => String(sd.departmentId) === newSubDeptParent,
          ).length + 1,
      }),
    onSuccess: () => {
      setNewSubDeptName("");
      refresh();
    },
    onError: fail,
  });
  const editSubDept = useMutation({
    mutationFn: ({ id, input }: { id: number; input: Record<string, unknown> }) =>
      updateSubDepartment(id, input),
    onSuccess: refresh,
    onError: fail,
  });

  const addGrade = useMutation({
    mutationFn: () =>
      createGrade({
        code: newGrade.trim(),
        level: newGradeLevel || null,
        sortOrder: (grades?.length ?? 0) + 1,
      }),
    onSuccess: () => {
      setNewGrade("");
      setNewGradeLevel("");
      refresh();
    },
    onError: fail,
  });
  const editGrade = useMutation({
    mutationFn: ({ id, input }: { id: number; input: Record<string, unknown> }) =>
      updateGrade(id, input),
    onSuccess: refresh,
    onError: fail,
  });

  const addCompany = useMutation({
    mutationFn: () =>
      createCompany({
        name: newCompany.name.trim(),
        // Empty boxes are absent values, not empty strings — `companyLabel`
        // falls back to the name on a null code, and would print "" for one.
        code: newCompany.code.trim() || null,
        registrationNo: newCompany.registrationNo.trim() || null,
        sortOrder: (companies?.length ?? 0) + 1,
      }),
    onSuccess: () => {
      setNewCompany({ name: "", code: "", registrationNo: "" });
      refresh();
    },
    onError: fail,
  });
  const editCompany = useMutation({
    mutationFn: ({ id, input }: { id: number; input: Record<string, unknown> }) =>
      updateCompany(id, input),
    onSuccess: refresh,
    onError: fail,
  });
  // Only ever succeeds for a company nothing references; the server answers
  // 409 naming the records in the way, and that message is the useful one.
  const removeCompany = useMutation({
    mutationFn: (id: number) => deleteCompany(id),
    onSuccess: refresh,
    onError: (e: Error) =>
      toast({
        title: "Could not delete",
        description: e.message,
        variant: "destructive",
      }),
  });

  return (
    <div className="p-6 space-y-5 max-w-[1100px] mx-auto">
      <div className="flex items-center gap-2">
        <Settings2 className="w-5 h-5 text-primary" />
        <h1 className="text-lg font-semibold">Reference Lists</h1>
        <Badge variant="outline" className="text-[10px]">
          HRMS
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground max-w-2xl">
        The lists every other HRMS screen picks from — the employee directory,
        recruitment requests, training targets and every dashboard chart all
        join to these rows by id, so renaming one here updates it everywhere at
        once. Set them up before keying in employees; a dropdown can only offer
        what exists here.
      </p>

      <Tabs defaultValue="departments">
          <TabsList className="h-8">
            <TabsTrigger value="companies" className="text-xs">
              Companies
            </TabsTrigger>
            <TabsTrigger value="departments" className="text-xs">
              Departments
            </TabsTrigger>
            <TabsTrigger value="subDepartments" className="text-xs">
              Sub-Departments
            </TabsTrigger>
            <TabsTrigger value="grades" className="text-xs">
              Grades
            </TabsTrigger>
          </TabsList>

          {/* The company register — the group's legal entities, and the only
              list here that is not an HRMS one: a recruitment request is
              simply the first record to name a company, and contracts, offer
              letters and payroll all point at the same rows. It lives on this
              screen because this project has no System module (that stayed in
              ODOS), and the API gates writes on HRMS edit access. */}
          <TabsContent value="companies" className="mt-3 space-y-3">
            <div className="flex gap-2">
              <Input
                className="h-9"
                placeholder="Registered legal name"
                value={newCompany.name}
                onChange={(e) =>
                  setNewCompany({ ...newCompany, name: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newCompany.name.trim())
                    addCompany.mutate();
                }}
              />
              <Input
                className="h-9 w-28"
                placeholder="Code"
                value={newCompany.code}
                onChange={(e) =>
                  setNewCompany({ ...newCompany, code: e.target.value })
                }
              />
              <Input
                className="h-9 w-40"
                placeholder="Registration no."
                value={newCompany.registrationNo}
                onChange={(e) =>
                  setNewCompany({
                    ...newCompany,
                    registrationNo: e.target.value,
                  })
                }
              />
              <Button
                size="sm"
                disabled={!newCompany.name.trim() || addCompany.isPending}
                onClick={() => addCompany.mutate()}
              >
                Add
              </Button>
            </div>
            <div className="border rounded-lg divide-y">
              {(companies ?? []).length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No companies registered yet. Add each legal entity the group
                  hires through — the Company dropdown on a recruitment request
                  can only offer what is listed here.
                </p>
              )}
              {(companies ?? []).map((c) => (
                <div key={c.id} className="flex items-center gap-2 p-2">
                  <Input
                    className="h-8 text-xs"
                    defaultValue={c.name}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== c.name)
                        editCompany.mutate({ id: c.id, input: { name } });
                    }}
                  />
                  <Input
                    className="h-8 text-xs w-28 shrink-0"
                    placeholder="Code"
                    defaultValue={c.code ?? ""}
                    onBlur={(e) => {
                      const code = e.target.value.trim() || null;
                      if (code !== c.code)
                        editCompany.mutate({ id: c.id, input: { code } });
                    }}
                  />
                  <Input
                    className="h-8 text-xs w-40 shrink-0"
                    placeholder="Registration no."
                    defaultValue={c.registrationNo ?? ""}
                    onBlur={(e) => {
                      const registrationNo = e.target.value.trim() || null;
                      if (registrationNo !== c.registrationNo)
                        editCompany.mutate({
                          id: c.id,
                          input: { registrationNo },
                        });
                    }}
                  />
                  <Button
                    size="sm"
                    variant={c.active ? "outline" : "secondary"}
                    className="h-8 text-[10px] shrink-0 w-24"
                    onClick={() =>
                      editCompany.mutate({
                        id: c.id,
                        input: { active: c.active ? 0 : 1 },
                      })
                    }
                  >
                    {c.active ? "Active" : "Retired"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 p-0 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Delete ${c.name}`}
                    disabled={removeCompany.isPending}
                    onClick={() => {
                      if (
                        confirm(
                          `Delete ${c.name}? This only works while no record names it — otherwise set it Retired instead.`,
                        )
                      )
                        removeCompany.mutate(c.id);
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-muted-foreground">
              The code is the short form used where the legal name doesn't fit —
              a table cell or a chart axis — and readers fall back to the name
              without one. Retiring a company keeps it on the records that
              already name it and drops it out of the picker for new ones;
              deleting is only for one registered by mistake, before anything
              has used it.
            </p>
          </TabsContent>

          <TabsContent value="departments" className="mt-3 space-y-3">
            <div className="flex gap-2">
              <Input
                className="h-9"
                placeholder="New department name"
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newDept.trim()) addDept.mutate();
                }}
              />
              <Button
                size="sm"
                disabled={!newDept.trim() || addDept.isPending}
                onClick={() => addDept.mutate()}
              >
                Add
              </Button>
            </div>
            <div className="border rounded-lg divide-y">
              {(departments ?? []).length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No departments yet.
                </p>
              )}
              {(departments ?? []).map((d) => (
                <div key={d.id} className="flex items-center gap-2 p-2">
                  <Input
                    className="h-8 text-xs"
                    defaultValue={d.name}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== d.name)
                        editDept.mutate({ id: d.id, input: { name } });
                    }}
                  />
                  <select
                    aria-label={`${d.name} reports to on the organisation chart`}
                    title="Organisation chart: the leader this department reports to"
                    className="h-8 w-56 shrink-0 rounded-md border bg-background px-2 text-[11px]"
                    value={d.reportsToEmployeeId ?? ""}
                    onChange={(e) =>
                      editDept.mutate({
                        id: d.id,
                        input: {
                          reportsToEmployeeId: e.target.value
                            ? Number(e.target.value)
                            : null,
                        },
                      })
                    }
                  >
                    <option value="">Reports to: automatic</option>
                    {leaders.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.gradeCode} · {e.position ?? "No title"} ·{" "}
                        {e.fullName}
                      </option>
                    ))}
                    {d.reportsToEmployeeId &&
                      !leaders.some((e) => e.id === d.reportsToEmployeeId) && (
                        <option value={d.reportsToEmployeeId}>
                          Employee #{d.reportsToEmployeeId}
                        </option>
                      )}
                  </select>
                  <Button
                    size="sm"
                    variant={d.active ? "outline" : "secondary"}
                    className="h-8 text-[10px] shrink-0 w-24"
                    onClick={() =>
                      editDept.mutate({
                        id: d.id,
                        input: { active: d.active ? 0 : 1 },
                      })
                    }
                  >
                    {d.active ? "Active" : "Retired"}
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] text-muted-foreground">
                Departments are retired, never deleted — employees, requests and
                survey responses point at them, and past records must keep
                reading correctly. "Reports to" sets who the department hangs
                under on the organisation chart; automatic picks a G1 to G4
                leader whose job title names the department, else the CEO.
              </p>
              {mayImport && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[10px] gap-1 shrink-0"
                  onClick={() => setImportOpen("departments")}
                >
                  <Upload className="w-3 h-3" /> Import
                </Button>
              )}
            </div>
          </TabsContent>

          <TabsContent value="subDepartments" className="mt-3 space-y-3">
            <div className="flex gap-2">
              <Select
                value={newSubDeptParent}
                onValueChange={setNewSubDeptParent}
              >
                <SelectTrigger className="h-9 w-48">
                  <SelectValue placeholder="Department…" />
                </SelectTrigger>
                <SelectContent>
                  {(departments ?? []).map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                className="h-9"
                placeholder="New sub-department name"
                value={newSubDeptName}
                onChange={(e) => setNewSubDeptName(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    newSubDeptName.trim() &&
                    newSubDeptParent
                  )
                    addSubDept.mutate();
                }}
              />
              <Button
                size="sm"
                disabled={
                  !newSubDeptName.trim() ||
                  !newSubDeptParent ||
                  addSubDept.isPending
                }
                onClick={() => addSubDept.mutate()}
              >
                Add
              </Button>
            </div>
            <div className="border rounded-lg divide-y">
              {(subDepartments ?? []).length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No sub-departments yet. They're optional — add them only for
                  departments that are actually divided into teams.
                </p>
              )}
              {(subDepartments ?? []).map((sd) => (
                <div key={sd.id} className="flex items-center gap-2 p-2">
                  {/* The parent is shown, not editable. Moving a team between
                      departments would strand everyone filed under it, so the
                      API refuses it once anyone is. */}
                  <span className="text-[11px] text-muted-foreground w-40 shrink-0 truncate">
                    {sd.departmentName ?? "—"}
                  </span>
                  <Input
                    className="h-8 text-xs"
                    defaultValue={sd.name}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== sd.name)
                        editSubDept.mutate({ id: sd.id, input: { name } });
                    }}
                  />
                  <Button
                    size="sm"
                    variant={sd.active ? "outline" : "secondary"}
                    className="h-8 text-[10px] shrink-0 w-24"
                    onClick={() =>
                      editSubDept.mutate({
                        id: sd.id,
                        input: { active: sd.active ? 0 : 1 },
                      })
                    }
                  >
                    {sd.active ? "Active" : "Retired"}
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] text-muted-foreground">
                A sub-department belongs to one department, and an employee's
                two must agree — the server rejects "Finance / Warehouse".
              </p>
              {mayImport && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[10px] gap-1 shrink-0"
                  onClick={() => setImportOpen("subDepartments")}
                >
                  <Upload className="w-3 h-3" /> Import
                </Button>
              )}
            </div>
          </TabsContent>

          <TabsContent value="grades" className="mt-3 space-y-3">
            {/* Suggestions, not constraints — typing anything else is fine. */}
            <datalist id="hrms-grade-levels">
              {[
                ...new Set([
                  ...GRADE_LEVELS,
                  ...(grades ?? [])
                    .map((g) => g.level)
                    .filter((l): l is string => !!l),
                ]),
              ].map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            <div className="flex gap-2">
              <Input
                className="h-9 w-28"
                placeholder="G1"
                value={newGrade}
                onChange={(e) => setNewGrade(e.target.value)}
              />
              {/* Free text, not a fixed list. The levels in use already
                  disagree with the recruitment vocabulary ("Management" vs
                  "Top Management"), and HR keeps meeting bands that fit
                  neither — a closed list here just meant existing rows
                  displayed blank. */}
              <Input
                className="h-9"
                placeholder="Level, e.g. Executive"
                value={newGradeLevel}
                onChange={(e) => setNewGradeLevel(e.target.value)}
                list="hrms-grade-levels"
              />
              <Button
                size="sm"
                disabled={!newGrade.trim() || addGrade.isPending}
                onClick={() => addGrade.mutate()}
              >
                Add
              </Button>
            </div>
            <div className="border rounded-lg divide-y">
              {(grades ?? []).length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No grades yet.
                </p>
              )}
              {(grades ?? []).map((g) => (
                <div key={g.id} className="flex items-center gap-2 p-2">
                  <Input
                    className="h-8 text-xs w-24"
                    defaultValue={g.code}
                    onBlur={(e) => {
                      const code = e.target.value.trim();
                      if (code && code !== g.code)
                        editGrade.mutate({ id: g.id, input: { code } });
                    }}
                  />
                  <Input
                    className="h-8 text-xs"
                    placeholder="Level"
                    defaultValue={g.level ?? ""}
                    list="hrms-grade-levels"
                    onBlur={(e) => {
                      const level = e.target.value.trim();
                      if (level !== (g.level ?? ""))
                        editGrade.mutate({ id: g.id, input: { level: level || null } });
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] text-muted-foreground">
                A grade is a job level — a code and the level it sits at. No pay
                data is held against it; the system stores no salary
                information at all.
              </p>
              {mayImport && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[10px] gap-1 shrink-0"
                  onClick={() => setImportOpen("grades")}
                >
                  <Upload className="w-3 h-3" /> Import
                </Button>
              )}
            </div>
          </TabsContent>
        </Tabs>

        {mayImport && (
          <>
            <SpreadsheetImportDialog
              title="Import Departments"
              description="One row per department. A name that already exists is reported as a duplicate rather than creating a second one."
              fileName="HRMS_Department_Import_Template"
              columns={DEPARTMENT_IMPORT_COLUMNS}
              createRow={(v) =>
                createDepartment({
                  name: v.name as string,
                  sortOrder: (v.sortOrder as number) ?? undefined,
                })
              }
              open={importOpen === "departments"}
              onOpenChange={(v) => setImportOpen(v ? "departments" : null)}
              onImported={refresh}
            />
            <SpreadsheetImportDialog
              title="Import Sub-Departments"
              description="One row per team, naming the department it belongs to. The department must already exist — this import will not create one, so a typo is reported instead of silently adding a department nobody meant."
              fileName="HRMS_SubDepartment_Import_Template"
              columns={SUB_DEPARTMENT_IMPORT_COLUMNS}
              createRow={(v) =>
                createSubDepartment({
                  departmentId: deptLookup(v.department as string, {
                    required: true,
                  })!,
                  name: v.name as string,
                  sortOrder: (v.sortOrder as number) ?? undefined,
                })
              }
              open={importOpen === "subDepartments"}
              onOpenChange={(v) => setImportOpen(v ? "subDepartments" : null)}
              onImported={refresh}
            />
            <SpreadsheetImportDialog
              title="Import Grades"
              description="One row per grade: the code and the level it sits at."
              fileName="HRMS_Grade_Import_Template"
              columns={GRADE_IMPORT_COLUMNS}
              createRow={(v) =>
                createGrade({
                  code: v.code as string,
                  level: (v.level as string) ?? null,
                  sortOrder: (v.sortOrder as number) ?? undefined,
                })
              }
              open={importOpen === "grades"}
              onOpenChange={(v) => setImportOpen(v ? "grades" : null)}
              onImported={refresh}
            />
          </>
        )}
    </div>
  );
}

