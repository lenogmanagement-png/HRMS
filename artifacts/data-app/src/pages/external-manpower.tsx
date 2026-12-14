import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CalendarClock,
  Contact,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserMinus,
  UserX,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth-provider";
import {
  contractEndedNoDecision,
  isAttritionReason,
  manpowerAge,
  manpowerStatus,
  terminationReasonLabel,
  todayMyt,
  type ManpowerStatus,
} from "@workspace/db/external-manpower";
import {
  ApiError,
  deleteExternalManpower,
  externalManpowerQueryKey,
  fetchExternalManpower,
  saveExternalManpower,
  type ExternalManpower,
  type ExternalManpowerInput,
} from "@/lib/external-manpower-api";
import { ExternalManpowerDialog } from "@/components/external-manpower-forms";
import {
  DeleteManpowerDialog,
  HistoryDialog,
  RehireDialog,
  TerminateDialog,
  TerminationDialog,
  shortDate,
} from "@/components/manpower-termination-dialogs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { OdosSyncStatus } from "@/components/odos-sync-status";
import {
  RegisterTable,
  ROW_TINT,
  type RegisterCard,
  type RegisterColumn,
  type RegisterLegendItem,
} from "@/components/register-table";

/* Laid out like ODOS's Overall Manpower Database, so the two registers read
   the same: All Manpower and Expiring Soon tabs, cards that filter, row tints
   for contract end dates, and the shared register table (components/
   register-table.tsx). The page runs the full width of the window. */

type Tab = "all" | "expiring" | "terminated";
type Expiry = "ok" | "expiring" | "ended";
type Row = ExternalManpower & {
  locationName: string;
  age: number | null;
  daysLeft: number | null;
  /** Contract end date against today; only for Active people. */
  expiry: Expiry;
  withinMonth: boolean;
  status: ManpowerStatus;
};

// As in ODOS: "Expiring Soon" means the contract ends within two months.
const EXPIRING_MONTHS = 2;
const DAY_MS = 86_400_000;
const dash = <span className="text-muted-foreground">—</span>;

function localIso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function monthsAhead(months: number) {
  const d = new Date();
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() !== day) d.setDate(0); // 31 Jan + 1 month → 28/29 Feb
  return localIso(d);
}
// Filled values first, then blanks; A–Z within each.
function byText(a: string | null, b: string | null) {
  if (!a !== !b) return a ? -1 : 1;
  return (a ?? "").localeCompare(b ?? "");
}

const COMPARE: Record<Tab, (a: Row, b: Row) => number> = {
  all: (a, b) =>
    byText(a.contractStartDate, b.contractStartDate) ||
    byText(a.name, b.name) ||
    a.id - b.id,
  expiring: (a, b) =>
    byText(a.contractEndDate, b.contractEndDate) ||
    byText(a.name, b.name) ||
    a.id - b.id,
  // Most recent leavers first.
  terminated: (a, b) =>
    byText(b.lastWorkingDay, a.lastWorkingDay) ||
    byText(a.name, b.name) ||
    a.id - b.id,
};

/* Jason, 2026-12-14: a contract end date passing never terminates anyone by
   itself (renewals are often merely late). These are listed for HR to extend
   the date or record "End of contract". */
const NO_DECISION: RegisterCard<Row> = {
  key: "ended",
  label: "Contract Ended, No Decision",
  hint: "Still Active, but the contract end date has passed. Extend the date or terminate with End of contract.",
  accent: "bg-orange-400",
  tone: "text-orange-700 dark:text-orange-300",
  test: (r) => r.expiry === "ended",
};

const CARDS: Record<Tab, RegisterCard<Row>[]> = {
  all: [
    {
      key: "ctr",
      label: "CTR",
      hint: "Contract term CTR",
      accent: "bg-sky-500",
      tone: "text-sky-700 dark:text-sky-300",
      test: (r) => r.contractTerm === "CTR",
    },
    {
      key: "freelance",
      label: "Freelance",
      hint: "Contract term Freelance",
      accent: "bg-violet-500",
      tone: "text-violet-700 dark:text-violet-300",
      test: (r) => r.contractTerm === "Freelance",
    },
    {
      key: "others",
      label: "Others",
      hint: "Contract term Others",
      accent: "bg-slate-400",
      tone: "text-foreground",
      test: (r) => r.contractTerm === "Others",
    },
    {
      key: "expiring",
      label: "Expiring Soon",
      hint: `Contract ends within ${EXPIRING_MONTHS} months`,
      accent: "bg-yellow-400",
      tone: "text-yellow-700 dark:text-yellow-300",
      test: (r) => r.expiry === "expiring",
    },
    NO_DECISION,
    {
      key: "leaving",
      label: "Leaving",
      hint: "Terminated with a last working day still ahead (notice period)",
      accent: "bg-rose-400",
      tone: "text-rose-700 dark:text-rose-300",
      test: (r) => r.status === "Leaving",
    },
  ],
  expiring: [
    NO_DECISION,
    {
      key: "month",
      label: "Within 1 Month",
      hint: "Contract ends within the next month",
      accent: "bg-yellow-400",
      tone: "text-yellow-700 dark:text-yellow-300",
      test: (r) => r.expiry === "expiring" && r.withinMonth,
    },
    {
      key: "two-months",
      label: "1 – 2 Months",
      hint: "Contract ends between one and two months from now",
      accent: "bg-sky-400",
      tone: "text-sky-700 dark:text-sky-300",
      test: (r) => r.expiry === "expiring" && !r.withinMonth,
    },
    {
      key: "no-remark",
      label: "No Remark Yet",
      hint: "Nobody has written a remark for this person",
      accent: "bg-slate-400",
      tone: "text-foreground",
      test: (r) => !r.remark,
    },
  ],
  terminated: [
    {
      key: "leaving",
      label: "Leaving",
      hint: "Last working day still ahead",
      accent: "bg-rose-400",
      tone: "text-rose-700 dark:text-rose-300",
      test: (r) => r.status === "Leaving",
    },
    {
      key: "terminated",
      label: "Terminated",
      hint: "Last working day has passed",
      accent: "bg-slate-500",
      tone: "text-foreground",
      test: (r) => r.status === "Terminated",
    },
    {
      key: "attrition",
      label: "Attrition",
      hint: "Resignation, termination by the company, absconding or other",
      accent: "bg-red-400",
      tone: "text-red-700 dark:text-red-300",
      test: (r) => isAttritionReason(r.terminationReason),
    },
    {
      key: "not-attrition",
      label: "Not Attrition",
      hint: "End of contract, client demobilisation or death",
      accent: "bg-sky-400",
      tone: "text-sky-700 dark:text-sky-300",
      test: (r) => !isAttritionReason(r.terminationReason),
    },
  ],
};

const LEAVING_TINT = "bg-rose-50 dark:bg-rose-500/15";

const LEGEND: Record<Tab, RegisterLegendItem[]> = {
  all: [
    {
      className: ROW_TINT.yellow,
      label: `Ends within ${EXPIRING_MONTHS} months`,
    },
    { className: ROW_TINT.orange, label: "Contract ended, no decision" },
    { className: LEAVING_TINT, label: "Leaving" },
  ],
  expiring: [
    { className: ROW_TINT.yellow, label: "Ends within 1 month" },
    { className: ROW_TINT.orange, label: "Contract ended, no decision" },
  ],
  terminated: [{ className: LEAVING_TINT, label: "Leaving (last day ahead)" }],
};

function rowTint(tab: Tab) {
  return (r: Row) =>
    r.status === "Leaving"
      ? LEAVING_TINT
      : r.expiry === "ended"
        ? ROW_TINT.orange
        : (tab === "all" ? r.expiry === "expiring" : r.withinMonth)
          ? ROW_TINT.yellow
          : "";
}

function buildColumns(onOpen: ((r: Row) => void) | null) {
  const text = (
    key: keyof Row,
    label: string,
    width: string,
    left = false,
  ): RegisterColumn<Row> => ({
    key,
    label,
    width,
    left,
    get: (r) => (r[key] == null ? "" : String(r[key])),
  });
  const money = (key: keyof Row, label: string): RegisterColumn<Row> => ({
    ...text(key, label, "min-w-[110px]"),
    money: true,
  });
  const date = (key: keyof Row, label: string): RegisterColumn<Row> => ({
    ...text(key, label, "min-w-[110px]"),
    date: true,
  });
  const columns = {
    name: {
      ...text("name", "Name", "min-w-[180px]", true),
      fixed: true,
      cell: (r: Row) => (
        <td key="name" className="px-2 py-2 font-medium">
          {onOpen ? (
            <button
              type="button"
              className="text-left text-primary hover:underline"
              title="Edit this person"
              onClick={() => onOpen(r)}
            >
              {r.name}
            </button>
          ) : (
            r.name
          )}
        </td>
      ),
    },
    attachedTo: text("locationName", "Attached To", "min-w-[160px]", true),
    contractPic: text("contractPic", "Contract PIC", "min-w-[140px]", true),
    contractTerm: text("contractTerm", "Contract Term", "min-w-[100px]"),
    icNumber: text("icNumber", "IC Number", "min-w-[120px]"),
    age: text("age", "Age", "min-w-[60px]"),
    phone: text("phone", "Phone Number", "min-w-[120px]"),
    position: text("position", "Position", "min-w-[150px]", true),
    level: text("level", "Level", "min-w-[110px]"),
    basicSalary: money("basicSalary", "Current Basic Salary (RM)"),
    basicEpf: money("basicEpf", "Basic EPF (Employer)"),
    basicSocso: money("basicSocso", "Basic SOCSO (Employer)"),
    basicEis: money("basicEis", "Basic EIS (Employer)"),
    otherAllowances: money("otherAllowances", "Other Allowances"),
    contractStartDate: date("contractStartDate", "Contract Start Date"),
    contractEndDate: date("contractEndDate", "Contract End Date"),
    daysLeft: {
      ...text("daysLeft", "Days Left", "min-w-[90px]"),
      cell: (r: Row) => (
        <td
          key="daysLeft"
          className={`px-2 py-2 text-center tabular-nums ${r.daysLeft != null && r.daysLeft < 0 ? "font-medium text-orange-700 dark:text-orange-300" : ""}`}
        >
          {r.daysLeft == null
            ? dash
            : r.daysLeft < 0
              ? `Ended ${-r.daysLeft}d ago`
              : r.daysLeft === 0
                ? "Ends today"
                : `${r.daysLeft}d`}
        </td>
      ),
    },
    status: {
      ...text("status", "Status", "min-w-[110px]"),
      cell: (r: Row) => (
        <td
          key="status"
          className={`px-2 py-2 text-center text-[11px] font-medium ${r.status === "Active" ? "text-emerald-700 dark:text-emerald-300" : r.status === "Leaving" ? "text-rose-700 dark:text-rose-300" : "text-muted-foreground"}`}
          title={
            r.status === "Active"
              ? undefined
              : `Last working day ${shortDate(r.lastWorkingDay)}`
          }
        >
          {r.status === "Leaving"
            ? `Leaving ${shortDate(r.lastWorkingDay)}`
            : r.status}
        </td>
      ),
    },
    lastWorkingDay: date("lastWorkingDay", "Last Working Day"),
    terminationReason: {
      ...text("terminationReason", "Reason", "min-w-[200px]", true),
      get: (r: Row) => terminationReasonLabel(r.terminationReason),
    },
    terminationNote: {
      ...text("terminationNote", "Note", "min-w-[220px]", true),
      cell: (r: Row) => (
        <td
          key="terminationNote"
          className="max-w-[320px] truncate px-2 py-2 text-left"
          title={r.terminationNote || undefined}
        >
          {r.terminationNote || dash}
        </td>
      ),
    },
    remark: {
      ...text("remark", "Remark", "min-w-[240px]", true),
      cell: (r: Row) => (
        <td
          key="remark"
          className="max-w-[360px] truncate px-2 py-2 text-left"
          title={r.remark || undefined}
        >
          {r.remark || dash}
        </td>
      ),
    },
  } satisfies Record<string, RegisterColumn<Row>>;
  const pick = (keys: (keyof typeof columns)[]) => keys.map((k) => columns[k]);
  return {
    // The user's column order.
    all: pick([
      "name",
      "status",
      "attachedTo",
      "contractPic",
      "contractTerm",
      "icNumber",
      "age",
      "phone",
      "position",
      "level",
      "basicSalary",
      "basicEpf",
      "basicSocso",
      "basicEis",
      "otherAllowances",
      "contractStartDate",
      "contractEndDate",
      "remark",
    ]),
    expiring: pick([
      "name",
      "icNumber",
      "position",
      "contractTerm",
      "attachedTo",
      "contractPic",
      "basicSalary",
      "contractStartDate",
      "contractEndDate",
      "daysLeft",
      "remark",
    ]),
    terminated: pick([
      "name",
      "status",
      "lastWorkingDay",
      "terminationReason",
      "terminationNote",
      "icNumber",
      "position",
      "contractTerm",
      "attachedTo",
      "contractPic",
      "contractStartDate",
      "contractEndDate",
    ]),
  } satisfies Record<Tab, RegisterColumn<Row>[]>;
}

export default function ExternalManpowerPage() {
  const canWrite = useCanWrite();
  const { toast } = useToast();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: externalManpowerQueryKey,
    queryFn: fetchExternalManpower,
  });
  const locations = query.data?.locations ?? [];
  const { user } = useAuth();
  const superAdmin = user?.role === "super_admin";
  const [tab, setTab] = useState<Tab>(() => {
    const hash = typeof window !== "undefined" ? window.location.hash : "";
    return hash === "#expiring"
      ? "expiring"
      : hash === "#terminated"
        ? "terminated"
        : "all";
  });
  const [editing, setEditing] = useState<ExternalManpower | "new" | null>(null);
  const [deleting, setDeleting] = useState<ExternalManpower | null>(null);
  const [terminating, setTerminating] = useState<ExternalManpower[] | "bulk" | null>(null);
  const [termination, setTermination] = useState<ExternalManpower | null>(null);
  const [rehiring, setRehiring] = useState<ExternalManpower | null>(null);
  const [history, setHistory] = useState<ExternalManpower | null>(null);
  const [duplicate, setDuplicate] = useState<{
    error: ApiError;
    input: ExternalManpowerInput;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () =>
    qc.invalidateQueries({ queryKey: externalManpowerQueryKey });

  // Everyone, with what the table shows worked out once.
  const rows = useMemo<Row[]>(() => {
    const today = localIso(new Date());
    const todayMy = todayMyt();
    const soon = monthsAhead(EXPIRING_MONTHS);
    const month = monthsAhead(1);
    const names = new Map(locations.map((l) => [l.id, l.name]));
    const midnight = new Date(`${today}T00:00:00`).getTime();
    return (query.data?.manpower ?? []).map((p) => {
      const end = p.contractEndDate;
      const status = manpowerStatus(p, todayMy);
      // Only someone still Active can be expiring or awaiting a decision;
      // a leaver's contract dates no longer call for one.
      const expiry: Expiry =
        status !== "Active" || !end
          ? "ok"
          : contractEndedNoDecision(p, today)
            ? "ended"
            : end <= soon
              ? "expiring"
              : "ok";
      return {
        ...p,
        locationName:
          p.projectLocationId == null
            ? ""
            : (names.get(p.projectLocationId) ?? ""),
        age: manpowerAge(p),
        daysLeft: end
          ? Math.round(
              (new Date(`${end}T00:00:00`).getTime() - midnight) / DAY_MS,
            )
          : null,
        expiry,
        withinMonth: expiry !== "ok" && !!end && end <= month,
        status,
      };
    });
  }, [query.data, locations]);
  // All Manpower is everyone still working, leavers on notice included;
  // the Terminated tab holds everyone with a termination.
  const working = useMemo(() => rows.filter((r) => r.status !== "Terminated"), [rows]);
  const expiring = useMemo(() => rows.filter((r) => r.expiry !== "ok"), [rows]);
  const leavers = useMemo(() => rows.filter((r) => r.status !== "Active"), [rows]);
  const columns = useMemo(
    () => buildColumns(canWrite ? (r) => setEditing(r) : null),
    [canWrite],
  );

  function changeTab(next: string) {
    setTab(next as Tab);
    window.history.replaceState(null, "", `#${next}`);
  }

  const section = (key: Tab, sectionRows: Row[], title: string) => (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b bg-muted/30 px-4 py-2.5">
        <h3 className="text-sm font-semibold">
          {title}
          {query.data && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              ({sectionRows.length} records)
            </span>
          )}
        </h3>
      </div>
      {query.isLoading ? (
        <div className="space-y-3 p-6">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : query.error ? (
        <div className="m-4 flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4" /> Could not load the manpower
            database
          </div>
          <p className="text-xs text-muted-foreground">
            {(query.error as Error).message}
          </p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <RegisterTable
          rows={sectionRows}
          columns={columns[key]}
          compare={COMPARE[key]}
          sortTitle={
            key === "expiring"
              ? "Sort by contract end date"
              : "Sort by contract start date (earliest first)"
          }
          storageKey={`external-manpower:${key}`}
          exportTitle={
            key === "expiring"
              ? "External Manpower Expiring Soon"
              : key === "terminated"
                ? "External Manpower Terminated"
                : "External Manpower Database"
          }
          emptyText={
            key === "expiring"
              ? `No contract ends within the next ${EXPIRING_MONTHS} months.`
              : key === "terminated"
                ? "Nobody has been terminated."
                : "No external manpower yet. Add the first person to start the database."
          }
          cards={CARDS[key]}
          legend={LEGEND[key]}
          rowTint={rowTint(key)}
          rowActions={(r) => (
            <div className="flex justify-center gap-0.5">
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                disabled={!canWrite}
                aria-label={`Edit ${r.name}`}
                title="Edit details"
                onClick={() => setEditing(r)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              {r.status === "Active" ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-destructive"
                  disabled={!canWrite}
                  aria-label={`Terminate ${r.name}`}
                  title="Terminate"
                  onClick={() => setTerminating([r])}
                >
                  <UserX className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  disabled={!canWrite}
                  aria-label={`Termination of ${r.name}`}
                  title="Change or undo the termination"
                  onClick={() => setTermination(r)}
                >
                  <UserMinus className="h-3.5 w-3.5" />
                </Button>
              )}
              {r.status === "Terminated" && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  disabled={!canWrite}
                  aria-label={`Rehire ${r.name}`}
                  title="Rehire"
                  onClick={() => setRehiring(r)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label={`History of ${r.name}`}
                title="History"
                onClick={() => setHistory(r)}
              >
                <History className="h-3.5 w-3.5" />
              </Button>
              {superAdmin && r.status === "Active" && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground"
                  disabled={!canWrite}
                  aria-label={`Delete ${r.name}`}
                  title="Delete a record created by mistake"
                  onClick={() => setDeleting(r)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        />
      )}
    </div>
  );

  return (
    <div className="w-full space-y-4 px-4 py-5 sm:px-6">
      {/* Kept short so the table gets the height: the button stays beside
          the title, and the ODOS status shares the tabs' row. */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Contact className="h-5 w-5" /> External Manpower Database
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            The master list of external manpower. Changes here are sent to ODOS
            automatically; click a name to edit it. People who leave are
            terminated, not deleted, so their history stays.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!canWrite || !query.data}
            onClick={() => setTerminating("bulk")}
          >
            <UserX className="mr-1.5 h-4 w-4" />
            Terminate several
          </Button>
          <Button
            size="sm"
            disabled={!canWrite || !query.data}
            onClick={() => setEditing("new")}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Add manpower
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={changeTab}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="h-8">
            <TabsTrigger value="all" className="gap-1.5 px-2.5 text-[11px]">
              <Users className="h-3 w-3" /> All Manpower
            </TabsTrigger>
            <TabsTrigger
              value="expiring"
              className="gap-1.5 px-2.5 text-[11px]"
            >
              <CalendarClock className="h-3 w-3" /> Expiring Soon
              {query.data && (
                <span className="ml-0.5 rounded-full bg-yellow-400/25 px-1.5 text-[10px] font-semibold tabular-nums text-yellow-800 dark:text-yellow-200">
                  {expiring.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="terminated"
              className="gap-1.5 px-2.5 text-[11px]"
            >
              <UserX className="h-3 w-3" /> Terminated
              {query.data && (
                <span className="ml-0.5 rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums">
                  {leavers.length}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
          <OdosSyncStatus />
        </div>
        <TabsContent value="all" className="mt-3">
          {section("all", working, "All Manpower")}
        </TabsContent>
        <TabsContent value="expiring" className="mt-3">
          {section(
            "expiring",
            expiring,
            `Expiring Soon — contract ends within ${EXPIRING_MONTHS} months`,
          )}
        </TabsContent>
        <TabsContent value="terminated" className="mt-3">
          {section(
            "terminated",
            leavers,
            "Terminated and Leaving",
          )}
        </TabsContent>
      </Tabs>

      {editing && (
        <ExternalManpowerDialog
          person={editing}
          locations={locations}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            setBusy(true);
            try {
              await saveExternalManpower(
                input,
                editing === "new" ? undefined : editing,
              );
              await refresh();
              toast({ title: editing === "new" ? "Manpower added" : "Saved" });
              setEditing(null);
            } catch (e) {
              // Same IC as someone on record: ask before adding a second one.
              if (
                e instanceof ApiError &&
                (e.code === "rehire_instead" || e.code === "duplicate_ic")
              ) {
                setDuplicate({ error: e, input });
                return;
              }
              throw e;
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {duplicate && (
        <Dialog open onOpenChange={(open) => !open && !busy && setDuplicate(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {duplicate.error.code === "rehire_instead"
                  ? "This person was terminated before"
                  : "This IC number is already in use"}
              </DialogTitle>
              <DialogDescription>{duplicate.error.message}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setDuplicate(null)}>
                Cancel
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await saveExternalManpower(duplicate.input, undefined, true);
                    await refresh();
                    toast({ title: "Manpower added" });
                    setDuplicate(null);
                    setEditing(null);
                  } catch (e) {
                    toast({
                      title: "Could not add",
                      description: e instanceof Error ? e.message : undefined,
                      variant: "destructive",
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Add anyway
              </Button>
              {duplicate.error.code === "rehire_instead" && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    const match = query.data?.manpower.find(
                      (p) => p.id === duplicate.error.matchId,
                    );
                    setDuplicate(null);
                    setEditing(null);
                    if (match) setRehiring(match);
                  }}
                >
                  Rehire instead
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {terminating && (
        <TerminateDialog
          people={terminating === "bulk" ? [] : terminating}
          everyone={terminating === "bulk" ? query.data?.manpower ?? [] : undefined}
          locations={locations}
          onClose={() => setTerminating(null)}
          onDone={async (count) => {
            await refresh();
            toast({
              title: count === 1 ? "Terminated" : `${count} people terminated`,
              description: "ODOS is updated with the last working day.",
            });
            setTerminating(null);
          }}
        />
      )}
      {termination && (
        <TerminationDialog
          person={termination}
          onClose={() => setTermination(null)}
          onDone={async (message) => {
            await refresh();
            toast({ title: message });
            setTermination(null);
          }}
        />
      )}
      {rehiring && (
        <RehireDialog
          person={rehiring}
          onClose={() => setRehiring(null)}
          onDone={async () => {
            await refresh();
            toast({ title: `${rehiring.name} rehired` });
            setRehiring(null);
          }}
        />
      )}
      {history && (
        <HistoryDialog person={history} onClose={() => setHistory(null)} />
      )}
      {deleting && (
        <DeleteManpowerDialog
          person={deleting}
          onClose={() => setDeleting(null)}
          onConfirm={async (reason) => {
            try {
              await deleteExternalManpower(deleting, reason);
              toast({ title: "Manpower deleted" });
              setDeleting(null);
            } finally {
              await refresh();
            }
          }}
        />
      )}
    </div>
  );
}
