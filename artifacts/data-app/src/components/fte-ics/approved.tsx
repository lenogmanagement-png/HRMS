import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { Link } from "wouter";
import { Download, Search } from "lucide-react";
import {
  FTE_COMPANIES,
  FTE_DEPARTMENTS,
  FTE_FIGURE_KEYS,
  fteDepartmentName,
  fteFigureLabels,
  ftePeriodLabel,
  sumFteFigures,
  type FteCompany,
} from "@workspace/db/fte-ics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cycleHref, fteKey, fteRequest, type ApprovedLine } from "@/lib/fte-ics-api";
import { cn } from "@/lib/utils";
import { ErrorText, LinesTable, Section } from "./shared";

/* Every employee line of the approved company reports (Jason, 18 Dec 2026). */

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";

export function ApprovedPayroll() {
  const [company, setCompany] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [department, setDepartment] = useState("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const params = new URLSearchParams();
  if (company) params.set("company", company);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (department) params.set("department", department);
  if (search) params.set("q", search);
  const query = useQuery({
    queryKey: [...fteKey, "approved", params.toString()],
    queryFn: () =>
      fteRequest<{ lines: ApprovedLine[]; truncated: boolean; periods: string[] }>(`/approved?${params.toString()}`),
  });
  const lines = query.data?.lines ?? [];
  const totals = useMemo(() => {
    const figures = sumFteFigures(lines.map((l) => l.figures));
    return { pax: lines.length, figures, costWithHrdf: figures.totalCost + figures.hrdf };
  }, [lines]);
  const exportExcel = () => {
    const rows = lines.map((l) => ({
      Reference: l.reference,
      Company: FTE_COMPANIES[l.company as FteCompany] ?? l.company,
      Month: ftePeriodLabel(l.period),
      Department: fteDepartmentName(l.department),
      Code: l.code,
      "Emp. Name": l.name,
      ...Object.fromEntries(FTE_FIGURE_KEYS.map((k) => [fteFigureLabels[k], l.figures[k] / 100])),
      "Total Cost + HRDF": (l.figures.totalCost + l.figures.hrdf) / 100,
      "Addition items": l.additionItems.map((x) => `${x.label} ${(x.sen / 100).toFixed(2)}`).join("; "),
      "Deduction items": l.deductionItems.map((x) => `${x.label} ${(x.sen / 100).toFixed(2)}`).join("; "),
      "Approved at": new Date(l.approvedAt).toLocaleString("en-GB", { timeZone: "Asia/Kuala_Lumpur" }),
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), "Approved payroll");
    XLSX.writeFile(book, `FTE-ICS-approved-payroll${from ? `-${from}` : ""}${to ? `-to-${to}` : ""}.xlsx`);
  };
  return (
    <div className="space-y-5">
      <Section
        title="Approved payroll"
        actions={
          <Button size="sm" variant="outline" disabled={!lines.length} onClick={exportExcel}>
            <Download className="size-4" /> Export to Excel
          </Button>
        }
      >
        <p className="text-sm text-muted-foreground">
          Every employee line from company payroll reports the CEO approved, with every column of the Infotech report.
        </p>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(q.trim());
          }}
        >
          <label className="space-y-1.5 text-sm font-medium">
            <span className="block">Company</span>
            <select className={selectClass} value={company} onChange={(e) => setCompany(e.target.value)}>
              <option value="">Both</option>
              {(Object.keys(FTE_COMPANIES) as FteCompany[]).map((k) => (
                <option key={k} value={k}>
                  {FTE_COMPANIES[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            <span className="block">From</span>
            <input type="month" className={selectClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            <span className="block">To</span>
            <input type="month" className={selectClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            <span className="block">Department</span>
            <select className={selectClass} value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All</option>
              {FTE_DEPARTMENTS.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            <span className="block">Code or name</span>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="LENOG001" className="w-48" />
          </label>
          <Button type="submit" variant="outline">
            <Search className="size-4" /> Search
          </Button>
        </form>
        {query.error ? (
          <ErrorText error={query.error} />
        ) : query.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !lines.length ? (
          <p className="text-sm text-muted-foreground">No approved payroll matches.</p>
        ) : (
          <>
            {query.data?.truncated && (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                Showing the first 5,000 lines. Narrow the filters to see the rest.
              </p>
            )}
            <LinesTable
              lines={lines.map((l, i) => ({ ...l, row: i + 1, no: null }))}
              totals={totals}
              extraColumns={[
                {
                  head: "Month",
                  cell: (l) => {
                    const a = l as unknown as ApprovedLine;
                    return (
                      <Link href={cycleHref(a.cycleId)} className={cn("text-primary hover:underline")}>
                        {a.company} {a.period}
                      </Link>
                    );
                  },
                },
                { head: "Department", cell: (l) => fteDepartmentName((l as unknown as ApprovedLine).department).replace(" Department", "") },
              ]}
            />
          </>
        )}
      </Section>
    </div>
  );
}
