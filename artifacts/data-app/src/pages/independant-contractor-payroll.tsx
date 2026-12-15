import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Wallet,
  Plus,
  FileDown,
  FileText,
  Upload,
  CheckCircle2,
  Pencil,
  Trash2,
  Users,
  Clock,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/components/auth-provider";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import {
  PAYROLL_MONTHS,
  payrollHours,
  formatPayPeriod,
  formatPayrollDate,
  type PayrollGroup,
  type PayrollEntryDuplicateWarning,
  getPayrollStatus,
  getRecordPaymentDate,
  projectCodeKey,
  type PayrollStatus,
} from "@workspace/db/freelance-payroll";
import {
  filterPayrollRecords,
  overviewProjectCodes,
  PAYROLL_STATUS_LABELS,
  summarizePayroll,
  totalPayroll as total,
} from "@/lib/freelance-payroll-register";
import {
  fetchPayroll,
  fetchPayrollPayslip,
  saveManpower,
  saveCategory,
  savePayroll,
  savePayrollGroup,
  PayrollEntryDuplicateError,
  deletePayroll,
  importPayroll,
  type PayrollRecord,
  type Manpower,
  type PayrollCategory,
  type PayrollBatch,
} from "@/lib/freelance-payroll-api";
import {
  parsePayrollWorkbook,
  type PayrollImportPreview,
} from "@/lib/freelance-payroll-excel";
import {
  PayrollEntryDialog,
  PayrollGroupDialog,
  NewPayrollDialog,
  type NewPayrollStart,
  ManpowerDialog,
  CategoryDialog,
  payrollMoney as money,
  payrollSelectClass,
  PayrollField,
} from "@/components/freelance-payroll-forms";
import { PayrollBatchWorkflowContent } from "@/pages/payroll-batch-workflow";
import { PayrollTableScroll } from "@/components/payroll-table-scroll";
import {
  IcpCategoryContractDialog,
  IcpGroupSrfTag,
  IcpSrfMatchDialog,
} from "@/components/icp-srf";
import { PayrollRegisterPdfPreview } from "@/components/payroll-register-pdf-preview";
import {
  PayrollBatchDialog,
  PayrollBatchReports,
  payrollBatchNumber,
} from "@/components/freelance-payroll-batches";

const th = "px-3 py-2.5 text-[11px] font-semibold text-muted-foreground";
const td = "px-3 py-2.5 text-xs align-top";
const numericCell = `${td} text-right tabular-nums whitespace-nowrap`;
const selectCell = "w-12 min-w-12 max-w-12 px-2 py-2.5 text-center align-top";
const payrollRegisterNumericHeaders = [
  "Rate per Hour / Lump Sum (RM)",
  "Total 1.0x Hours",
  "Total 1.5x Hours",
  "Total 2.0x Hours",
  "Subtotal (RM)",
  "Adjustment 1 (RM)",
  "Adjustment 2 (RM)",
  "Grand Total (RM)",
];
const payrollRegisterHeaders = [
  "Select",
  "Manpower",
  "Contract / Reference",
  ...payrollRegisterNumericHeaders,
  "Remark",
  "Payroll Month",
  "Pay Period",
  "Payroll Status",
  "Actions",
];
const canAddToBatch = (row: PayrollRecord) =>
  !row.batchId && getPayrollStatus(row) === "PENDING";
function groupRegisterRows(rows: PayrollRecord[]) {
  const items: { groupId: number | null; members: PayrollRecord[] }[] = [];
  const groups = new Map<number, PayrollRecord[]>();
  for (const row of rows) {
    const groupId = row.groupId ?? null;
    const members = groupId === null ? undefined : groups.get(groupId);
    if (members) {
      members.push(row);
    } else {
      const members = [row];
      items.push({ groupId, members });
      if (groupId !== null) groups.set(groupId, members);
    }
  }
  return items;
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="p-10 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}
function SummaryTable({
  headers,
  numericHeaders = [],
  children,
  label = "Payroll table",
}: {
  headers: string[];
  numericHeaders?: string[];
  children: ReactNode;
  label?: string;
}) {
  return (
    <PayrollTableScroll label={label}>
      <table className="w-full">
        <thead className="sticky top-0 z-10 bg-muted">
          <tr>
            {headers.map((h) => (
              <th
                className={
                  h === "Select"
                    ? "w-12 min-w-12 max-w-12 px-2 py-2.5 text-center text-[11px] font-semibold text-muted-foreground"
                    : `${th} ${numericHeaders.includes(h) ? "text-right leading-tight whitespace-normal" : "text-left whitespace-nowrap"}`
                }
                key={h}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </PayrollTableScroll>
  );
}
function Status({
  record,
  batch,
}: {
  record: PayrollRecord;
  batch?: PayrollBatch;
}) {
  const status = getPayrollStatus(record, batch);
  const paymentDate = getRecordPaymentDate(
    {
      ...record,
      scheduledPaymentDate: record.details.scheduledPaymentDate,
    },
    batch,
  );
  const colors = {
    PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    DONE: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  };
  return (
    <div>
      <span
        aria-label={`Payroll status ${record.id}`}
        data-status={status}
        className={`inline-block rounded-full px-2 py-1 text-[11px] font-semibold ${colors[status]}`}
      >
        {PAYROLL_STATUS_LABELS[status]}
      </span>
      {record.workbookPayment?.status === "DONE" && !paymentDate && (
        <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
          Verify payment date
        </p>
      )}
      {paymentDate && (
        <p className="mt-1 text-xs text-muted-foreground">{paymentDate}</p>
      )}
    </div>
  );
}

export default function IndependantContractorPayroll() {
  const { user } = useAuth(),
    canWrite = useCanWrite(),
    { toast } = useToast(),
    qc = useQueryClient();
  const query = useQuery({
    queryKey: ["freelance-payroll"],
    queryFn: fetchPayroll,
  });
  const people = query.data?.manpower ?? [],
    categories = query.data?.categories ?? [],
    records = query.data?.records ?? [];
  const batches = query.data?.batches ?? [];
  const groups = query.data?.groups ?? [];
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const batchById = useMemo(
    () => new Map(batches.map((batch) => [batch.id, batch])),
    [query.data],
  );
  const [reportBatchId, setReportBatchId] = useState<number | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [payslipBusy, setPayslipBusy] = useState<number | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    pdf: Blob;
    fileName: string;
  } | null>(null);
  const [batchRows, setBatchRows] = useState<PayrollRecord[] | null>(null);
  const [tab, setTab] = useState("overview");
  const [year, setYear] = useState(2026),
    [month, setMonth] = useState("all"),
    [category, setCategory] = useState("all"),
    [approval, setApproval] = useState<PayrollStatus | "all">("all"),
    [search, setSearch] = useState("");
  const [directorySearch, setDirectorySearch] = useState(""),
    [page, setPage] = useState(0),
    [peoplePage, setPeoplePage] = useState(0);
  const [projectCode, setProjectCode] = useState("");
  const detectedCodes = query.data?.projectCodes ?? [];
  const projectOptions = useMemo(
    () => overviewProjectCodes(records, categories, category, detectedCodes),
    [records, categories, category, detectedCodes],
  );
  const effectiveProjectCode = projectOptions.some(
    (code) => projectCodeKey(code) === projectCode,
  )
    ? projectCode
    : "";
  useEffect(() => {
    if (projectCode && !effectiveProjectCode) setProjectCode("");
  }, [projectCode, effectiveProjectCode]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<number>>(
    new Set(),
  );
  const [entryChoice, setEntryChoice] = useState(false);
  // First step of + New payroll: contract, month and SRF (kept for Change).
  const [newStart, setNewStart] = useState<NewPayrollStart | null>(null);
  const [groupEditing, setGroupEditing] = useState<PayrollGroup | "new" | null>(
    null,
  );
  const [editing, setEditing] = useState<PayrollRecord | "new" | null>(null),
    [personEditing, setPersonEditing] = useState<Manpower | "new" | null>(null),
    [categoryEditing, setCategoryEditing] = useState<
      PayrollCategory | "new" | null
    >(null);
  const [contractMapping, setContractMapping] =
    useState<PayrollCategory | null>(null);
  const [srfMatching, setSrfMatching] = useState(false);
  const [busy, setBusy] = useState(false),
    [reading, setReading] = useState(false),
    [preview, setPreview] = useState<PayrollImportPreview | null>(null);
  const [confirmation, setConfirmation] = useState<{
    rows: PayrollRecord[];
  } | null>(null);
  const [entryConfirmation, setEntryConfirmation] = useState<{
    warning: PayrollEntryDuplicateWarning;
    save: (token?: string) => Promise<void>;
  } | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const filtered = useMemo(
    () =>
      filterPayrollRecords(records, batchById, {
        year,
        month,
        category,
        approval,
        search,
      }),
    [records, batchById, year, month, category, approval, search],
  );
  const registerItems = useMemo(() => groupRegisterRows(filtered), [filtered]);
  const pageCount = Math.max(1, Math.ceil(registerItems.length / 50));
  useEffect(() => {
    setPage(0);
    setSelected(new Set());
  }, [year, month, category, approval, search]);
  useEffect(() => {
    setPeoplePage(0);
  }, [directorySearch]);
  useEffect(() => {
    setPage((p) => Math.min(p, pageCount - 1));
  }, [pageCount]);
  useEffect(() => {
    setSelected(
      (s) =>
        new Set(
          [...s].filter((id) =>
            filtered.some((r) => r.id === id && canAddToBatch(r)),
          ),
        ),
    );
  }, [query.data]);
  const shown = registerItems.slice(page * 50, (page + 1) * 50);
  const registerRows = shown.flatMap<
    PayrollRecord | { groupId: number; members: PayrollRecord[] }
  >(({ groupId, members }) => {
    if (groupId === null || members.length === 1) return members;
    const heading = { groupId, members };
    return collapsedGroups.has(groupId) ? [heading] : [heading, ...members];
  });
  const overview = useMemo(
    () =>
      filterPayrollRecords(
        records,
        batchById,
        { year, month, category, approval, search },
        { categories, code: effectiveProjectCode },
      ),
    [
      records,
      batchById,
      year,
      month,
      category,
      approval,
      search,
      categories,
      effectiveProjectCode,
    ],
  );
  const selectedRows = filtered.filter(
    (r) => selected.has(r.id) && canAddToBatch(r),
  );
  const selectedSummary = summarizePayroll(selectedRows, batchById);
  function updateSelection(rows: PayrollRecord[], checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const row of rows) {
        if (!checked) next.delete(row.id);
        else if (canAddToBatch(row)) next.add(row.id);
      }
      return next;
    });
  }
  const directory = people.filter((p) =>
    `${p.name} ${p.nric} ${p.bankName} ${p.bankAccount}`
      .toLowerCase()
      .includes(directorySearch.toLowerCase()),
  );
  const peopleSummary = useMemo(() => {
    const groups = new Map<
      number,
      { name: string; records: PayrollRecord[] }
    >();
    for (const r of overview) {
      const group = groups.get(r.details.manpowerId) ?? {
        name: r.details.name,
        records: [],
      };
      group.records.push(r);
      groups.set(r.details.manpowerId, group);
    }
    return [...groups].sort(
      (a, b) => total(b[1].records) - total(a[1].records),
    );
  }, [overview]);
  const categorySummary = useMemo(() => {
    const groups = new Map<string, PayrollRecord[]>();
    for (const r of overview)
      groups.set(r.categoryName, [...(groups.get(r.categoryName) ?? []), r]);
    return [...groups];
  }, [overview]);
  const summary = useMemo(
    () => summarizePayroll(overview, batchById),
    [overview, batchById],
  );
  const years = [
    ...new Set([
      2026,
      ...Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i),
      year,
      ...records.map((r) => r.details.year),
    ]),
  ].sort((a, b) => b - a);
  async function mutate(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await action();
      await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
      toast({ title: message });
    } finally {
      setBusy(false);
    }
  }
  async function saveWithDuplicateWarning(
    save: (token?: string) => Promise<void>,
    token?: string,
  ) {
    try {
      await save(token);
      setEntryConfirmation(null);
    } catch (error) {
      if (error instanceof PayrollEntryDuplicateError) {
        setEntryConfirmation({ warning: error.warning, save });
        return;
      }
      setEntryConfirmation(null);
      throw error;
    }
  }
  function fail(e: unknown) {
    toast({
      title: "Payroll action failed",
      description: e instanceof Error ? e.message : "Please try again.",
      variant: "destructive",
    });
  }
  async function retrievePayslip(record: PayrollRecord) {
    setPayslipBusy(record.id);
    try {
      const { pdf, fileName } = await fetchPayrollPayslip(
        record.id,
        record.payslip?.status !== "current",
      );
      const url = URL.createObjectURL(pdf);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      fail(error);
    } finally {
      await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
      setPayslipBusy(null);
    }
  }
  async function generatePdf() {
    if (!user) return;
    const filters = { year, month, category, approval, search };
    setGeneratingPdf(true);
    try {
      const [
        { data },
        { createPayrollRegisterPdf, payrollRegisterPdfFileName },
        { default: logo },
      ] = await Promise.all([
        query.refetch({ throwOnError: true }),
        import("@/lib/freelance-payroll-register-pdf"),
        import("@assets/logo_lenog_1783142058982.jpeg?inline"),
      ]);
      if (!data)
        throw new Error("Payroll records are unavailable. Please try again.");
      const freshBatchById = new Map(
        data.batches.map((batch) => [batch.id, batch]),
      );
      const rows = filterPayrollRecords(data.records, freshBatchById, filters);
      const doc = createPayrollRegisterPdf(rows, freshBatchById, {
        filters,
        contractName:
          data.categories.find((item) => String(item.id) === category)?.name ??
          categories.find((item) => String(item.id) === category)?.name,
        generatedBy: `${user.firstName} ${user.lastName}`.trim() || user.email,
        generatedAt: new Date(),
        logo,
      });
      setPdfPreview({
        pdf: doc.output("blob"),
        fileName: payrollRegisterPdfFileName(filters),
      });
    } catch (error) {
      toast({
        title: "Could not generate the payroll PDF",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setGeneratingPdf(false);
    }
  }
  const reportTitle = `${year} · ${month === "all" ? "All months" : PAYROLL_MONTHS[Number(month) - 1]}`;
  function openBatch(id: number) {
    setReportBatchId(id);
  }
  return (
    <div className="mx-auto w-full max-w-[1720px] px-5 py-5 sm:px-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground mb-1">
            HR Administration
          </p>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Wallet className="h-5 w-5 text-primary" />
            Independent Contractor Payroll
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Track freelance manpower pay and approvals. Payment is managed in
            batch reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!query.data || busy || reading || !canWrite}
            onClick={() => upload.current?.click()}
          >
            <Upload className="w-3.5 h-3.5 mr-1.5" />
            {reading ? "Reading workbook…" : "Import workbook"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setTab("batches")}>
            <FileDown className="w-3.5 h-3.5 mr-1.5" />
            Batch reports
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!user || !query.data || busy || generatingPdf}
            onClick={generatePdf}
          >
            <FileText className="w-3.5 h-3.5 mr-1.5" />
            {generatingPdf ? "Generating PDF…" : "Generate PDF Report"}
          </Button>
          <Button
            size="sm"
            disabled={!canWrite || busy || !query.data}
            onClick={() => {
              if (!people.length) {
                setTab("manpower");
                setPersonEditing("new");
                toast({
                  title: "Add manpower first",
                  description:
                    "Save their details, then create a payroll entry.",
                });
              } else {
                setNewStart(null);
                setEntryChoice(true);
              }
            }}
          >
            <Plus className="w-4 h-4 mr-1.5" />
            New payroll
          </Button>
        </div>
      </header>
      <input
        ref={upload}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        aria-label="Import payroll workbook"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (file.size > 10 * 1024 * 1024) {
            fail(new Error("Choose a workbook smaller than 10 MB."));
            return;
          }
          setReading(true);
          try {
            setPreview(
              await parsePayrollWorkbook(await file.arrayBuffer(), categories),
            );
          } catch (e) {
            fail(e);
          } finally {
            setReading(false);
          }
        }}
      />
      {query.isLoading ? (
        <Card>
          <Empty>Loading payroll tracker…</Empty>
        </Card>
      ) : query.isError ? (
        <Card>
          <div className="p-6 text-sm space-y-3">
            <p role="alert" className="text-destructive">
              {query.error.message}
            </p>
            <Button
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch({ cancelRefetch: false })}
            >
              {query.isFetching ? "Retrying…" : "Retry"}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <TabsList className="h-auto flex-wrap justify-start gap-1">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="register">Payroll Register</TabsTrigger>
              <TabsTrigger value="batches">Payroll Batch Reports</TabsTrigger>
              <TabsTrigger value="manpower">
                Manpower &amp; Bank Details
              </TabsTrigger>
              <TabsTrigger value="references">Reference Lists</TabsTrigger>
            </TabsList>
            {(tab === "overview" || tab === "register") && (
              <Card className="p-4 shadow-sm">
                <div
                  className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${tab === "overview" ? "xl:grid-cols-7" : "xl:grid-cols-6"}`}
                >
                  <PayrollField label="Payroll year">
                    <select
                      aria-label="Payroll year filter"
                      className={payrollSelectClass}
                      value={year}
                      onChange={(e) => setYear(Number(e.target.value))}
                    >
                      {years.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </PayrollField>
                  <PayrollField label="Payroll month">
                    <select
                      aria-label="Payroll month filter"
                      className={payrollSelectClass}
                      value={month}
                      onChange={(e) => setMonth(e.target.value)}
                    >
                      <option value="all">All months</option>
                      {PAYROLL_MONTHS.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </PayrollField>
                  <PayrollField label="Contract / Project">
                    <select
                      aria-label="Contract filter"
                      className={payrollSelectClass}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="all">All contracts / projects</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </PayrollField>
                  {tab === "overview" && (
                    <PayrollField label="Project Code">
                      <select
                        aria-label="Project Code filter"
                        className={payrollSelectClass}
                        value={effectiveProjectCode}
                        onChange={(e) => setProjectCode(e.target.value)}
                      >
                        <option value="">All Project Codes</option>
                        {!projectOptions.length && (
                          <option value="no-project-codes" disabled>
                            No Project Codes for this selection
                          </option>
                        )}
                        {projectOptions.map((code) => (
                          <option
                            key={projectCodeKey(code)}
                            value={projectCodeKey(code)}
                          >
                            {code}
                          </option>
                        ))}
                      </select>
                    </PayrollField>
                  )}
                  <PayrollField label="Payroll status">
                    <select
                      aria-label="Payroll status filter"
                      className={payrollSelectClass}
                      value={approval}
                      onChange={(e) =>
                        setApproval(e.target.value as PayrollStatus | "all")
                      }
                    >
                      <option value="all">All statuses</option>
                      {Object.entries(PAYROLL_STATUS_LABELS).map(
                        ([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ),
                      )}
                    </select>
                  </PayrollField>
                  <div className="col-span-2">
                    <PayrollField label="Search">
                      <Input
                        aria-label="Search payroll"
                        placeholder="Name, NRIC, reference or PIC…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </PayrollField>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Payroll month determines the reporting period.
                    {tab === "overview" &&
                      " Project Code applies to the Overview."}
                  </span>
                  <button
                    className="text-primary hover:underline ml-3 shrink-0"
                    onClick={() => {
                      setMonth("all");
                      setCategory("all");
                      setProjectCode("");
                      setApproval("all");
                      setSearch("");
                    }}
                  >
                    Reset filters
                  </button>
                </div>
              </Card>
            )}
            <TabsContent value="overview" className="space-y-4">
              <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[
                  {
                    label: "Total payroll",
                    value: money(summary.amount),
                    sub: `${summary.entries} payroll entries`,
                    icon: Wallet,
                    color: "text-primary",
                  },
                  {
                    label: "Done payroll",
                    value: money(summary.doneAmount),
                    sub: `${summary.doneEntries} entries marked Done`,
                    icon: CheckCircle2,
                    color: "text-emerald-600",
                  },
                  {
                    label: "Pending payroll",
                    value: money(summary.pendingAmount),
                    sub: `${summary.pendingEntries} entries awaiting payment confirmation`,
                    icon: Clock,
                    color: "text-amber-600",
                  },
                  {
                    label: "Manpower",
                    value: String(summary.manpower),
                    sub: "Individuals in the filtered payroll",
                    icon: Users,
                    color: "text-violet-600",
                  },
                ].map((m) => (
                  <Card key={m.label} className="p-4 shadow-sm">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>{m.label}</span>
                      <m.icon className={`h-4 w-4 ${m.color}`} />
                    </div>
                    <p
                      className={`text-2xl font-semibold mt-3 tabular-nums ${m.color}`}
                    >
                      {m.value}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {m.sub}
                    </p>
                  </Card>
                ))}
              </div>
              {!overview.length && (
                <Card>
                  <Empty>
                    {records.length
                      ? "No payroll entries match these filters."
                      : "Start by adding manpower and creating a payroll entry, or import the reference workbook."}
                  </Empty>
                </Card>
              )}
              <div className="grid xl:grid-cols-2 gap-4">
                <Card className="overflow-hidden shadow-sm">
                  <h2 className="p-4 border-b text-sm font-semibold">
                    Monthly payroll summary · {year}
                  </h2>
                  <SummaryTable
                    label="Monthly payroll summary table"
                    headers={[
                      "Month",
                      "Entries",
                      "Done (RM)",
                      "Pending (RM)",
                      "Total (RM)",
                    ]}
                  >
                    {PAYROLL_MONTHS.map((m, i) => {
                      const rs = overview.filter(
                        (r) => r.details.month === i + 1,
                      );
                      const monthSummary = summarizePayroll(rs, batchById);
                      return (
                        <tr key={m}>
                          <td className={td}>{m}</td>
                          <td className={td}>{rs.length}</td>
                          <td className={td}>
                            {money(monthSummary.doneAmount)}
                          </td>
                          <td className={td}>
                            {money(monthSummary.pendingAmount)}
                          </td>
                          <td className={`${td} font-semibold`}>
                            {money(total(rs))}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-muted/40 font-semibold">
                      <td className={td}>Grand total</td>
                      <td className={td}>{summary.entries}</td>
                      <td className={td}>{money(summary.doneAmount)}</td>
                      <td className={td}>{money(summary.pendingAmount)}</td>
                      <td className={td}>{money(summary.amount)}</td>
                    </tr>
                  </SummaryTable>
                </Card>
                <Card className="overflow-hidden shadow-sm">
                  <h2 className="p-4 border-b text-sm font-semibold">
                    Individual freelance payroll
                  </h2>
                  <div>
                    <SummaryTable
                      label="Individual payroll summary table"
                      headers={["Name", "Entries", "Total (RM)"]}
                    >
                      {peopleSummary.map(([id, g]) => (
                        <tr key={id}>
                          <td className={td}>{g.name}</td>
                          <td className={td}>{g.records.length}</td>
                          <td className={`${td} font-semibold`}>
                            {money(total(g.records))}
                          </td>
                        </tr>
                      ))}
                    </SummaryTable>
                    {!peopleSummary.length && (
                      <Empty>No manpower payroll in this period.</Empty>
                    )}
                  </div>
                </Card>
              </div>
              <Card className="overflow-hidden shadow-sm">
                <h2 className="p-4 border-b text-sm font-semibold">
                  Contract / project payroll by month
                </h2>
                <SummaryTable
                  label="Contract payroll by month table"
                  headers={[
                    "Contract / Project",
                    ...PAYROLL_MONTHS.map((m) => m.slice(0, 3)),
                    "Grand total",
                  ]}
                >
                  {categorySummary.map(([name, rs]) => (
                    <tr key={name}>
                      <td className={`${td} min-w-56`}>{name}</td>
                      {PAYROLL_MONTHS.map((m, i) => (
                        <td className={`${td} whitespace-nowrap`} key={m}>
                          {total(
                            rs.filter((r) => r.details.month === i + 1),
                          ).toLocaleString("en-MY", {
                            minimumFractionDigits: 2,
                          })}
                        </td>
                      ))}
                      <td className={`${td} font-semibold whitespace-nowrap`}>
                        {money(total(rs))}
                      </td>
                    </tr>
                  ))}
                </SummaryTable>
                {!categorySummary.length && (
                  <Empty>No contract / project payroll in this period.</Empty>
                )}
              </Card>
            </TabsContent>
            <TabsContent value="register">
              <Card className="overflow-hidden shadow-sm">
                <div className="p-4 border-b flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">Payroll register</h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      {filtered.length} entries · {money(total(filtered))}
                    </p>
                    <p
                      className="text-xs text-muted-foreground mt-1"
                      aria-live="polite"
                    >
                      {selectedSummary.entries} selected ·{" "}
                      {selectedSummary.manpower} manpower ·{" "}
                      {money(selectedSummary.amount)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={!canWrite || busy || !selectedRows.length}
                      onClick={() => setBatchRows(selectedRows)}
                    >
                      <FileDown className="w-3.5 h-3.5 mr-1.5" />
                      Create batch report ({selectedRows.length})
                    </Button>
                  </div>
                </div>
                <p className="px-4 py-3 text-xs text-muted-foreground border-b">
                  Select eligible entries individually or by payroll group.
                  Group selection applies to entries matching the current
                  filters. Green dots indicate entries already included in a
                  batch.
                </p>
                <SummaryTable
                  label="Payroll register table"
                  numericHeaders={payrollRegisterNumericHeaders}
                  headers={payrollRegisterHeaders}
                >
                  {registerRows.map((r) => {
                    if ("members" in r) {
                      const { groupId, members } = r;
                      const eligible = members.filter(canAddToBatch);
                      const checkedCount = eligible.filter((row) =>
                        selected.has(row.id),
                      ).length;
                      const allChecked =
                        eligible.length > 0 && checkedCount === eligible.length;
                      const mixed =
                        (checkedCount > 0 && !allChecked) ||
                        (eligible.length > 0 &&
                          eligible.length < members.length);
                      const expanded = !collapsedGroups.has(groupId);
                      const label = `Payroll group #${groupId}`;
                      const summaryId = `payroll-group-${groupId}-selection`;
                      return (
                        <tr key={`group-${groupId}`} className="bg-muted/50">
                          <td className={selectCell}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${label}`}
                              aria-describedby={summaryId}
                              checked={allChecked}
                              ref={(input) => {
                                if (input) input.indeterminate = mixed;
                              }}
                              disabled={
                                !canWrite || busy || eligible.length === 0
                              }
                              onChange={() =>
                                updateSelection(members, !allChecked)
                              }
                            />
                          </td>
                          <td
                            className={td}
                            colSpan={payrollRegisterHeaders.length - 1}
                          >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 font-semibold hover:text-primary"
                                aria-expanded={expanded}
                                onClick={() =>
                                  setCollapsedGroups((previous) => {
                                    const next = new Set(previous);
                                    if (expanded) next.add(groupId);
                                    else next.delete(groupId);
                                    return next;
                                  })
                                }
                              >
                                <ChevronRight
                                  className={`h-4 w-4 ${expanded ? "rotate-90" : ""}`}
                                  aria-hidden="true"
                                />
                                {label}
                              </button>
                              <span className="text-muted-foreground">
                                {members[0].details.reference}
                              </span>
                              <span
                                id={summaryId}
                                className="text-muted-foreground"
                              >
                                {checkedCount} selected · {eligible.length} of{" "}
                                {members.length} eligible
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    }
                    const group = r.groupId
                      ? groupById.get(r.groupId)
                      : undefined;
                    const paid = r.workbookPayment?.status === "DONE";
                    return (
                      <tr key={r.id} className="hover:bg-muted/20">
                        <td className={selectCell}>
                          <input
                            type="checkbox"
                            aria-label={`Select payroll ${r.id}`}
                            checked={selected.has(r.id) && canAddToBatch(r)}
                            disabled={!canWrite || busy || !canAddToBatch(r)}
                            title={
                              r.batchId
                                ? `Included in batch ${payrollBatchNumber(r.batchId)}`
                                : getPayrollStatus(r) === "DONE"
                                  ? "Payment is already done"
                                  : "Select for a batch report"
                            }
                            onChange={(e) =>
                              updateSelection([r], e.target.checked)
                            }
                          />
                          {r.batchId && (
                            <button
                              className="mx-auto mt-1 flex h-4 w-4 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                              aria-label={`View payroll batch ${payrollBatchNumber(r.batchId)}`}
                              title={`Included in ${payrollBatchNumber(r.batchId)}`}
                              onClick={() => {
                                setTab("batches");
                                const batch = batches.find(
                                  (batch) => batch.id === r.batchId,
                                );
                                if (batch) openBatch(batch.id);
                              }}
                            >
                              <span
                                aria-hidden="true"
                                className="h-2.5 w-2.5 rounded-full bg-emerald-500 dark:bg-emerald-400"
                              />
                            </button>
                          )}
                        </td>
                        <td className={`${td} min-w-44`}>
                          <p className="font-medium">{r.details.name}</p>
                          <p className="text-muted-foreground mt-1">
                            {r.details.position}
                          </p>
                          <p className="text-muted-foreground">
                            {r.details.bankName} · {r.details.bankAccount}
                          </p>
                        </td>
                        <td className={`${td} min-w-44`}>
                          <p>{r.categoryName}</p>
                          <p className="font-medium mt-1">
                            {r.details.reference}
                          </p>
                          <p className="text-muted-foreground">
                            PIC: {r.details.pic}
                          </p>
                          <p className="text-muted-foreground">Entry #{r.id}</p>
                          {group && (
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 mt-1 text-xs"
                              aria-label={`Edit payroll group ${group.id} for ${r.details.name}`}
                              disabled={!canWrite || busy}
                              onClick={() => setGroupEditing(group)}
                            >
                              Payroll group #{group.id}
                            </Button>
                          )}
                          {group?.odosSrf && (
                            <div className="mt-1">
                              <IcpGroupSrfTag srf={group.odosSrf} />
                            </div>
                          )}
                        </td>
                        <td className={numericCell}>
                          {r.details.mode === "hourly"
                            ? `${money(r.details.rate)}/hour`
                            : money(r.details.lumpSum)}
                        </td>
                        {payrollHours(r.details).map((hours, index) => (
                          <td key={index} className={numericCell}>
                            {hours}
                          </td>
                        ))}
                        <td className={numericCell}>{money(r.subtotal)}</td>
                        <td className={numericCell}>
                          {money(r.details.adjustment ?? 0)}
                        </td>
                        <td className={numericCell}>
                          {money(r.details.adjustment2 ?? 0)}
                        </td>
                        <td className={`${numericCell} font-semibold`}>
                          {money(r.grandTotal)}
                        </td>
                        <td
                          className={`${td} min-w-48 max-w-72 whitespace-pre-wrap text-left [overflow-wrap:anywhere]`}
                        >
                          {r.details.remark || "-"}
                        </td>
                        <td className={`${td} whitespace-nowrap`}>
                          <p className="text-muted-foreground">
                            {PAYROLL_MONTHS[r.details.month - 1]}{" "}
                            {r.details.year}
                          </p>
                        </td>
                        <td className={`${td} min-w-28 tabular-nums`}>
                          {formatPayPeriod(r.details)}
                        </td>
                        <td className={`${td} min-w-36`}>
                          <Status
                            record={r}
                            batch={
                              r.batchId ? batchById.get(r.batchId) : undefined
                            }
                          />
                        </td>
                        <td className={td}>
                          <div className="flex flex-wrap gap-1">
                            {r.payslip?.status === "current" ? (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                disabled={payslipBusy !== null}
                                aria-label={`Download payslip for entry ${r.id}`}
                                title={`Download payslip · Version ${r.payslip.version}`}
                                onClick={() => void retrievePayslip(r)}
                              >
                                <FileDown className="h-4 w-4" />
                              </Button>
                            ) : r.payslip && canWrite ? (
                              <div className="space-y-1">
                                {r.payslip.status === "outdated" && (
                                  <p className="text-muted-foreground">
                                    Payslip outdated
                                  </p>
                                )}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-auto px-2 py-1 text-xs whitespace-normal"
                                  disabled={payslipBusy !== null}
                                  onClick={() => void retrievePayslip(r)}
                                >
                                  {payslipBusy === r.id
                                    ? "Generating…"
                                    : r.payslip.status === "outdated"
                                      ? "Regenerate Payslip"
                                      : "Generate Payslip"}
                                </Button>
                              </div>
                            ) : null}
                            {!group && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                title={
                                  paid || (r.batchId && !r.recoverable)
                                    ? "This batch locks the payroll entry"
                                    : "Edit payroll"
                                }
                                aria-label={`Edit payroll ${r.id}`}
                                disabled={
                                  !canWrite ||
                                  busy ||
                                  paid ||
                                  Boolean(r.batchId && !r.recoverable)
                                }
                                onClick={() => setEditing(r)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {!group && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-destructive"
                                title={
                                  r.batchId
                                    ? "Done payroll cannot be deleted"
                                    : "Delete payroll"
                                }
                                aria-label={`Delete payroll ${r.id}`}
                                disabled={
                                  !canWrite ||
                                  busy ||
                                  paid ||
                                  Boolean(r.batchId)
                                }
                                onClick={() => setConfirmation({ rows: [r] })}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </SummaryTable>
                {!filtered.length && (
                  <Empty>
                    No payroll entries found. Add a payroll entry or adjust the
                    filters.
                  </Empty>
                )}
                <div className="p-3 border-t flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                  <div className="flex gap-3">
                    <button
                      className="hover:text-primary"
                      disabled={!canWrite || busy}
                      onClick={() =>
                        updateSelection(
                          shown.flatMap((item) => item.members),
                          true,
                        )
                      }
                    >
                      Select this page
                    </button>
                    <button
                      className="hover:text-primary"
                      onClick={() => setSelected(new Set())}
                    >
                      Clear selection
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page === 0}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <span>
                      Page {page + 1} of {pageCount}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page + 1 >= pageCount}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </Card>
            </TabsContent>
            <TabsContent value="batches">
              <PayrollBatchReports batches={batches} onOpen={openBatch} />
            </TabsContent>
            <TabsContent value="manpower">
              <Card className="overflow-hidden shadow-sm">
                <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">
                      Manpower &amp; bank details
                    </h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      {people.length} people · reusable details for payroll
                      entry
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      aria-label="Search manpower"
                      placeholder="Search manpower…"
                      value={directorySearch}
                      onChange={(e) => setDirectorySearch(e.target.value)}
                    />
                    <Button
                      size="sm"
                      disabled={!canWrite || busy}
                      onClick={() => setPersonEditing("new")}
                    >
                      <Plus className="w-4 h-4 mr-1" />
                      Add manpower
                    </Button>
                  </div>
                </div>
                <SummaryTable
                  label="Manpower and bank details table"
                  headers={[
                    "Name",
                    "NRIC",
                    "Bank Name",
                    "Account No.",
                    "Position",
                    "Remark",
                    "Actions",
                  ]}
                >
                  {directory
                    .slice(peoplePage * 50, (peoplePage + 1) * 50)
                    .map((p) => (
                      <tr key={p.id}>
                        <td className={`${td} font-medium`}>{p.name}</td>
                        <td className={td}>{p.nric || "—"}</td>
                        <td className={td}>{p.bankName || "—"}</td>
                        <td className={`${td} font-mono`}>
                          {p.bankAccount || "—"}
                        </td>
                        <td className={td}>{p.position || "—"}</td>
                        <td className={`${td} max-w-72`}>{p.remark || "—"}</td>
                        <td className={td}>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!canWrite || busy}
                            onClick={() => setPersonEditing(p)}
                          >
                            Edit
                          </Button>
                        </td>
                      </tr>
                    ))}
                </SummaryTable>
                {!directory.length && (
                  <Empty>
                    No manpower found. Add a person to begin recording payroll.
                  </Empty>
                )}
                <div className="p-3 border-t flex items-center justify-end gap-3 text-xs">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!peoplePage}
                    onClick={() => setPeoplePage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <span>
                    Page {peoplePage + 1} of{" "}
                    {Math.max(1, Math.ceil(directory.length / 50))}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={(peoplePage + 1) * 50 >= directory.length}
                    onClick={() => setPeoplePage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </Card>
            </TabsContent>
            <TabsContent value="references">
              <Card className="overflow-hidden shadow-sm">
                <div className="p-4 border-b flex justify-between items-center gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">
                      Contract / project categories
                    </h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      Dropdown options based on the workbook Reference sheet.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {user?.isPayrollHr &&
                      categories.some((c) => c.odosContractId) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canWrite || busy}
                          onClick={() => setSrfMatching(true)}
                        >
                          Link older groups to SRFs
                        </Button>
                      )}
                    <Button
                      size="sm"
                      disabled={!canWrite || busy}
                      onClick={() => setCategoryEditing("new")}
                    >
                      <Plus className="w-4 h-4 mr-1" />
                      Add category
                    </Button>
                  </div>
                </div>
                <SummaryTable
                  label="Payroll reference lists table"
                  headers={[
                    "Contract / Project / Miscellaneous",
                    "Department in charge",
                    "Contract Management contract",
                    "Actions",
                  ]}
                >
                  {categories.map((c) => (
                    <tr key={c.id}>
                      <td className={td}>
                        {c.name}
                        {!!c.projectCodes?.length && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {c.projectCodes.join(", ")}
                          </p>
                        )}
                      </td>
                      <td className={td}>{c.department}</td>
                      <td className={td}>
                        {c.odosContractLabel ?? (
                          <span className="text-muted-foreground">
                            Not mapped
                          </span>
                        )}
                      </td>
                      <td className={td}>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!canWrite || busy}
                          onClick={() => setCategoryEditing(c)}
                        >
                          Edit
                        </Button>
                        {user?.isPayrollHr && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!canWrite || busy}
                            onClick={() => setContractMapping(c)}
                          >
                            {c.odosContractId ? "Change CM contract" : "Map to CM contract"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </SummaryTable>
              </Card>
              <Card className="mt-4 p-4 text-sm space-y-2 shadow-sm">
                <h2 className="font-semibold">Payroll guidelines</h2>
                <p className="text-muted-foreground">
                  Use a category from the reference list and enter the SRF,
                  project code or reference number for each payroll. Choose
                  hourly pay with hours at 1.0×, 1.5× and 2.0×, or enter a lump
                  sum. Negative adjustments deduct pay; positive adjustments add
                  to it.
                </p>
                <p className="text-muted-foreground">
                  Prepared, Reviewed and Management approval signatures are
                  collected through Show report. HR finalises the report and
                  sends it for payment. Payroll stays Pending until an
                  authorised HR payroll user confirms the completed payment
                  date.
                </p>
                <p className="text-muted-foreground">
                  Select entries outside a batch in Payroll Register and choose
                  Create batch report. Saved reports appear in Payroll Batch
                  Reports, with PDF download and approval lines. Each entry can
                  belong to one active batch at a time. Open a rejected report
                  to resubmit its available entries.
                </p>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
      {entryChoice && (
        <NewPayrollDialog
          categories={categories}
          year={year}
          initial={newStart ?? undefined}
          onClose={() => {
            setEntryChoice(false);
            setNewStart(null);
          }}
          onContinue={(start) => {
            setEntryChoice(false);
            setNewStart(start);
            // The SRF link sits on a payroll group, so a single manpower
            // with an SRF is saved as a group of one.
            if (start.multiple || start.srf) setGroupEditing("new");
            else setEditing("new");
          }}
        />
      )}
      {groupEditing && (
        <PayrollGroupDialog
          key={groupEditing === "new" ? "new" : groupEditing.id}
          group={groupEditing === "new" ? undefined : groupEditing}
          groups={groups}
          records={
            groupEditing === "new"
              ? []
              : records
                  .filter((row) => row.groupId === groupEditing.id)
                  .sort((a, b) => a.id - b.id)
          }
          people={people}
          categories={categories}
          year={year}
          busy={busy}
          start={groupEditing === "new" ? (newStart ?? undefined) : undefined}
          onBack={
            groupEditing === "new" && newStart
              ? () => {
                  setGroupEditing(null);
                  setEntryChoice(true);
                }
              : undefined
          }
          onOpenGroup={setGroupEditing}
          onClose={() => setGroupEditing(null)}
          onSave={(payload) =>
            saveWithDuplicateWarning(async (token) => {
              await mutate(async () => {
                try {
                  await savePayrollGroup(
                    payload,
                    groupEditing === "new" ? undefined : groupEditing.id,
                    token,
                  );
                } catch (error) {
                  // Refresh group matches and register versions after a rejected save.
                  if (!(error instanceof PayrollEntryDuplicateError))
                    await qc.invalidateQueries({
                      queryKey: ["freelance-payroll"],
                    });
                  throw error;
                }
              }, "Payroll group saved");
              setYear(payload.scope.year);
              setTab("register");
              setGroupEditing(null);
            })
          }
        />
      )}
      {editing && (
        <PayrollEntryDialog
          key={editing === "new" ? "new" : editing.id}
          record={editing}
          people={people}
          categories={categories}
          year={year}
          busy={busy}
          start={editing === "new" ? (newStart ?? undefined) : undefined}
          onBack={
            editing === "new" && newStart
              ? () => {
                  setEditing(null);
                  setEntryChoice(true);
                }
              : undefined
          }
          onClose={() => setEditing(null)}
          onSave={(p) =>
            saveWithDuplicateWarning(async (token) => {
              await mutate(
                () =>
                  savePayroll(
                    p,
                    editing === "new" ? undefined : editing,
                    token,
                  ),
                "Payroll saved",
              );
              setYear(p.year);
              setTab("register");
              setEditing(null);
            })
          }
        />
      )}
      {personEditing && (
        <ManpowerDialog
          key={personEditing === "new" ? "new" : personEditing.id}
          person={personEditing}
          busy={busy}
          onClose={() => setPersonEditing(null)}
          onSave={async (p) => {
            const person = personEditing === "new" ? undefined : personEditing;
            await mutate(
              () => saveManpower(p, person?.id, person?.version),
              "Manpower saved",
            );
            setPersonEditing(null);
          }}
        />
      )}
      {contractMapping && (
        <IcpCategoryContractDialog
          key={contractMapping.id}
          category={contractMapping}
          onClose={() => setContractMapping(null)}
        />
      )}
      {srfMatching && <IcpSrfMatchDialog onClose={() => setSrfMatching(false)} />}
      {categoryEditing && (
        <CategoryDialog
          key={categoryEditing === "new" ? "new" : categoryEditing.id}
          category={categoryEditing}
          detectedCodes={detectedCodes}
          busy={busy}
          onClose={() => setCategoryEditing(null)}
          onSave={async (p) => {
            const c = categoryEditing === "new" ? undefined : categoryEditing;
            await mutate(
              () => saveCategory(p, c?.id, c?.version),
              "Category saved",
            );
            setCategoryEditing(null);
          }}
        />
      )}
      {pdfPreview && (
        <PayrollRegisterPdfPreview
          {...pdfPreview}
          onClose={() => setPdfPreview(null)}
        />
      )}
      {reportBatchId !== null && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !reportBusy) setReportBatchId(null);
          }}
        >
          <DialogContent className="w-[calc(100vw-1.5rem)] max-w-none sm:max-w-[96vw] max-h-[94vh] overflow-y-auto p-0">
            <DialogHeader className="sr-only">
              <DialogTitle>Payroll batch report</DialogTitle>
              <DialogDescription>
                Prepare, review, approve and finalise this payroll report in
                four steps.
              </DialogDescription>
            </DialogHeader>
            <PayrollBatchWorkflowContent
              key={reportBatchId}
              id={reportBatchId}
              onClose={() => setReportBatchId(null)}
              onBusyChange={setReportBusy}
              onOpenBatch={setReportBatchId}
            />
          </DialogContent>
        </Dialog>
      )}
      {batchRows && (
        <PayrollBatchDialog
          rows={batchRows}
          defaultName={reportTitle}
          onClose={() => setBatchRows(null)}
          onCreated={async (saved) => {
            qc.setQueryData(["payroll-batch", saved.id], saved);
            await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
            toast({ title: "Batch report saved" });
            setSelected(new Set());
            setBatchRows(null);
            setTab("batches");
          }}
        />
      )}
      {confirmation && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setConfirmation(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete payroll entry?</DialogTitle>
              <DialogDescription>
                This removes the payroll entry for{" "}
                {confirmation.rows[0].details.name},{" "}
                {money(confirmation.rows[0].grandTotal)}. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmation(null)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  try {
                    await mutate(
                      () => deletePayroll(confirmation.rows[0]),
                      "Payroll deleted",
                    );
                    setConfirmation(null);
                  } catch (error) {
                    await qc.invalidateQueries({
                      queryKey: ["freelance-payroll"],
                    });
                    setConfirmation(null);
                    fail(error);
                  }
                }}
              >
                {busy ? "Deleting…" : "Delete"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {preview && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setPreview(null);
          }}
        >
          <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Review workbook import</DialogTitle>
              <DialogDescription>
                Review the workbook payment statuses and totals before
                importing. Existing payroll entries can be updated in place.
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-3 gap-3 text-sm">
              <Card className="p-3">
                <p className="text-xs text-muted-foreground">
                  Valid payroll rows
                </p>
                <strong>
                  {preview.data.records.length} / {preview.sourceRows}
                </strong>
              </Card>
              <Card className="p-3">
                <p className="text-xs text-muted-foreground">
                  Recorded payroll total
                </p>
                <strong>{money(preview.total)}</strong>
              </Card>
              <Card className="p-3">
                <p className="text-xs text-muted-foreground">
                  Directory records
                </p>
                <strong>{preview.data.manpower.length}</strong>
              </Card>
            </div>
            <div
              className="grid gap-3 text-sm sm:grid-cols-3"
              aria-label="Workbook payment status summary"
            >
              <Card className="p-3">
                <p className="text-xs text-muted-foreground">Done rows</p>
                <strong>
                  {preview.statusSummary.done.count} ·{" "}
                  {money(preview.statusSummary.done.amount)}
                </strong>
              </Card>
              <Card className="p-3">
                <p className="text-xs text-muted-foreground">Pending rows</p>
                <strong>
                  {preview.statusSummary.pending.count} ·{" "}
                  {money(preview.statusSummary.pending.amount)}
                </strong>
              </Card>
              <Card className="p-3">
                <p className="text-xs text-muted-foreground">
                  Missing or unrecognised status
                </p>
                <strong>{preview.statusSummary.unknown}</strong>
              </Card>
            </div>
            {preview.statusSummary.doneWithoutDate > 0 && (
              <p
                role="status"
                className="text-sm text-amber-700 dark:text-amber-300"
              >
                {preview.statusSummary.doneWithoutDate} Done rows need HR to
                verify the payment date.
              </p>
            )}
            {preview.issues.length > 0 && (
              <div className="rounded border border-destructive/30 p-3">
                <h3 className="text-sm font-semibold text-destructive">
                  {preview.issues.length} rows cannot create new payroll entries
                </h3>
                <div className="max-h-40 overflow-y-auto text-xs mt-2 space-y-1">
                  {preview.issues.map((issue, i) => (
                    <p key={i}>{issue}</p>
                  ))}
                </div>
              </div>
            )}
            {preview.warnings.length > 0 && (
              <details className="text-sm rounded border p-3">
                <summary className="cursor-pointer font-medium">
                  {preview.warnings.length} source data notes
                </summary>
                <div className="max-h-40 overflow-y-auto text-xs mt-2 space-y-1">
                  {preview.warnings.map((issue, i) => (
                    <p key={i}>{issue}</p>
                  ))}
                </div>
              </details>
            )}
            <p className="text-xs text-muted-foreground">
              Imports retain the source payroll month and recorded Grand Total.
              The status counts include all workbook rows. Amounts include only
              rows with valid payroll totals. For{" "}
              {preview.data.paymentUpdates?.length ?? 0} rows, the import can
              recover payment information only if it finds a matching existing
              entry.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                Cancel
              </Button>
              <Button
                disabled={
                  busy ||
                  !canWrite ||
                  (!preview.data.records.length &&
                    !preview.data.paymentUpdates?.length)
                }
                onClick={async () => {
                  try {
                    await saveWithDuplicateWarning(async (token) => {
                      await mutate(async () => {
                        const result = await importPayroll(preview.data, token);
                        toast({
                          title: `${result.added} payroll entries imported`,
                          description: `${result.paymentsUpdated} existing payments updated; ${result.skipped} unchanged rows; ${result.needsReview} rows to review for missing or ambiguous workbook matches.`,
                        });
                      }, "Workbook import complete");
                      setPreview(null);
                    });
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                {busy
                  ? "Importing…"
                  : preview.data.records.length
                    ? `Import ${preview.data.records.length} valid rows`
                    : "Update matching payment information"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {entryConfirmation && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setEntryConfirmation(null);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                Potential duplicate payroll entry detected
              </DialogTitle>
              <DialogDescription>
                Review the matching payroll entries before continuing.
              </DialogDescription>
            </DialogHeader>
            <ul className="space-y-2 text-sm">
              {entryConfirmation.warning.matches.map((match, index) => (
                <li key={index} className="rounded-md border p-3">
                  <p className="font-medium">{match.name}</p>
                  {match.overlap ? (
                    <>
                      <p>Contract / reference · {match.code}</p>
                      <p>
                        Existing pay period · {formatPayPeriod(match.overlap)}
                      </p>
                      <p>
                        Payroll month ·{" "}
                        {PAYROLL_MONTHS[match.overlap.month - 1]}{" "}
                        {match.overlap.year}
                        {" · "}
                        {PAYROLL_STATUS_LABELS[match.overlap.status]}
                      </p>
                    </>
                  ) : (
                    <p>
                      {match.code} ·{" "}
                      {match.scheduledPaymentDate &&
                        formatPayrollDate(match.scheduledPaymentDate)}
                      {" · "}
                      {money(match.grandTotal)}
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    {match.entryId === null
                      ? "Another entry in this save"
                      : `Existing payroll entry #${match.entryId}`}
                  </p>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setEntryConfirmation(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() =>
                  saveWithDuplicateWarning(
                    entryConfirmation.save,
                    entryConfirmation.warning.token,
                  ).catch(fail)
                }
              >
                Continue Anyway
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
