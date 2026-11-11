import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Network, RefreshCw, Search, FileDown, ImageDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { DashboardShell, DashboardHeader } from "@/components/report-ui";
import { fetchOrgChart, type OrgEmployee } from "@/lib/org-chart-api";
import { layoutChart, selectNodes } from "@/lib/org-chart-layout";
import { exportOrgChart } from "@/lib/org-chart-export";
import { OrgChartCanvas } from "@/components/org-chart-canvas";
import { OrgChartAdmin } from "@/components/org-chart-admin";

export default function HrmsOrganisationChart() {
  const chart = useQuery({
    queryKey: ["hrms-organisation-chart", "official"],
    queryFn: fetchOrgChart,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const [search, setSearch] = useState(""),
    [department, setDepartment] = useState("");
  const [admin, setAdmin] = useState(false),
    [employee, setEmployee] = useState<OrgEmployee | null>(null);
  const [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState("");
  const nodes = useMemo(
    () => selectNodes(chart.data?.positions ?? [], search, department),
    [chart.data?.positions, search, department],
  );
  async function exportChart(kind: "pdf" | "png") {
    setExporting(true);
    setExportError("");
    try {
      // Re-authorize and read latest committed records before creating any export.
      const latest = await chart.refetch();
      if (latest.error || !latest.data?.ready)
        throw new Error("Refresh failed. Export was cancelled.");
      const current = selectNodes(latest.data.positions, search, department);
      await exportOrgChart(
        layoutChart(current),
        kind,
        latest.data.departments.find((d) => String(d.id) === department)
          ?.name ?? "All departments",
      );
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <DashboardShell>
      <DashboardHeader
        title="Company Organisation Chart"
        icon={<Network className="h-5 w-5" />}
      />
      <p className="text-sm text-muted-foreground">
        Approved positions and reporting relationships, linked to current
        employee records.
      </p>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void chart.refetch()}
          disabled={chart.isFetching}
        >
          <RefreshCw className="mr-1 h-4 w-4" />
          Refresh
        </Button>
        {chart.data?.canAdmin && chart.data.ready && (
          <Button
            variant={admin ? "default" : "outline"}
            size="sm"
            onClick={() => setAdmin(!admin)}
          >
            {admin ? "View official chart" : "HR administration"}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {chart.data &&
            `Updated ${new Date(chart.data.generatedAt).toLocaleString()}`}
        </span>
      </div>
      {chart.isLoading && <p role="status">Loading organisation chart…</p>}
      {chart.error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive p-4 text-sm text-destructive"
        >
          {chart.error.message}
        </p>
      )}
      {chart.data && !chart.data.ready && (
        <p className="rounded-xl border bg-card p-6">
          Organisation chart setup is pending. Contact HR for availability.
        </p>
      )}
      {chart.data?.ready &&
        (admin && chart.data.canAdmin ? (
          <OrgChartAdmin chart={chart.data} />
        ) : (
          <>
            <div className="mb-4 grid items-end gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_auto]">
              <div>
                <Label htmlFor="org-search">
                  Search employees or positions
                </Label>
                <div className="relative">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="org-search"
                    className="pl-9"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Employee name or position title"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="org-filter">Department</Label>
                <select
                  id="org-filter"
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                >
                  <option value="">All departments</option>
                  {chart.data.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={exporting || !nodes.length || chart.isError}
                  onClick={() => void exportChart("pdf")}
                >
                  <FileDown className="mr-1 h-4 w-4" />
                  Export PDF
                </Button>
                <Button
                  variant="outline"
                  disabled={exporting || !nodes.length || chart.isError}
                  onClick={() => void exportChart("png")}
                >
                  <ImageDown className="mr-1 h-4 w-4" />
                  Export PNG
                </Button>
              </div>
            </div>
            {exporting && (
              <p role="status" className="mb-3 text-sm">
                Preparing complete selected chart…
              </p>
            )}
            {exportError && (
              <p role="alert" className="mb-3 text-sm text-destructive">
                {exportError}
              </p>
            )}
            <p className="mb-3 text-xs text-muted-foreground">
              {nodes.length} position(s) including reporting ancestors ·{" "}
              {nodes.filter((n) => n.vacant).length} vacant · Exports include
              expanded branches regardless of screen zoom.
            </p>
            {nodes.length ? (
              <OrgChartCanvas
                key={search + ":" + department}
                nodes={nodes}
                onEmployee={setEmployee}
              />
            ) : (
              <div className="rounded-xl border bg-card p-8 text-center">
                <Network className="mx-auto mb-3 h-9 w-9 text-primary" />
                <p>
                  {chart.data.positions.length
                    ? "No matching employees or positions."
                    : "No approved organisation structure yet."}
                </p>
                {chart.data.canAdmin && !chart.data.positions.length && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Open HR administration to prepare positions or review the
                    2026 reference structure.
                  </p>
                )}
              </div>
            )}
            <details className="mt-5 rounded-xl border bg-card p-4">
              <summary className="cursor-pointer text-sm font-semibold">
                Accessible organisation list
              </summary>
              <ul className="mt-3 space-y-3 text-sm">
                {nodes.map((n) => (
                  <li key={n.id}>
                    <strong>{n.title}</strong> ·{" "}
                    {n.departmentName ?? "Company-wide"}
                    <br />
                    <span className="text-muted-foreground">
                      Reports to{" "}
                      {chart.data!.positions.find((p) => p.id === n.parentId)
                        ?.title ?? "company root"}
                    </span>
                    <div>
                      {n.vacant
                        ? "Vacant"
                        : n.occupants.map((e) => (
                            <button
                              key={e.id}
                              className="mr-3 text-primary underline"
                              onClick={() => setEmployee(e)}
                            >
                              {e.fullName}
                            </button>
                          ))}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          </>
        ))}
      <Dialog
        open={!!employee}
        onOpenChange={(open) => {
          if (!open) setEmployee(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{employee?.fullName}</DialogTitle>
            <DialogDescription>Employee organisation profile</DialogDescription>
          </DialogHeader>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-muted-foreground">Current job title</dt>
              <dd>{employee?.position ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Current department</dt>
              <dd>{employee?.departmentName ?? "Not recorded"}</dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>
    </DashboardShell>
  );
}
