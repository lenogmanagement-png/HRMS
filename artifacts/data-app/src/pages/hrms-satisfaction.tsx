import { useSurveyRound } from "@/hooks/use-survey-round";
import { useCanWrite } from "@/components/module-scope";
import { SECTION_QUESTIONS, SURVEY_SECTIONS, type SectionAnswers } from "@workspace/db/survey-sections";
import { SatisfactionSections } from "@/components/satisfaction-sections";
import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Star,
  Plus,
  ShieldCheck,
  Send,
  TrendingUp,
  Lock,
  Info,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useAuth } from "@/components/auth-provider";
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import {
  canImportHrms,
  makeLookup,
  SURVEY_RESPONSE_IMPORT_COLUMNS,
} from "@/lib/hrms-import-columns";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import {
  legendCaps,
  useChartPalette,
  tooltipStyle,
  gridStyle,
} from "@/lib/chart-palette";
import { useToast } from "@/hooks/use-toast";
import {
  createSurveyRound,
  updateSurveyRound,
  submitResponse,
  getRoundByDepartment,
  getRoundSections,
  getOutstanding,
  listEmployees,
  MIN_REPORTABLE_RESPONSES,
  type SurveyRound,
} from "@/lib/hrms-api";

function Tile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="bg-card border rounded-lg p-3">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </p>
      <p className={`text-xl font-bold mt-0.5 tabular-nums ${tone ?? ""}`}>{value}</p>
      {sub && <p className="text-[10px] text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

export default function HrmsSatisfactionPage() {
  const palette = useChartPalette();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [roundOpen, setRoundOpen] = useState(false);
  const [respondOpen, setRespondOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const { user } = useAuth();
  const mayImport = canImportHrms(user?.role);
  const canWrite = useCanWrite();
  const { rounds, current, setSelectedId } = useSurveyRound();
  const { data: employees } = useQuery({
    queryKey: ["hrms-employees"],
    queryFn: () => listEmployees(),
  });

  const { data: byDept } = useQuery({
    queryKey: ["hrms-survey-dept", current?.id],
    queryFn: () => getRoundByDepartment(current!.id),
    enabled: !!current,
  });
  const { data: outstanding } = useQuery({
    queryKey: ["hrms-survey-outstanding", current?.id],
    queryFn: () => getOutstanding(current!.id),
    enabled: !!current && current.status === "open",
  });

  const sectionsQuery = useQuery({
    queryKey: ["hrms-survey-sections", current?.id],
    queryFn: () => getRoundSections(current!.id),
    enabled: !!current,
    refetchOnWindowFocus: true,
  });
  const [sectionAnswers, setSectionAnswers] = useState<SectionAnswers>({});

  const [roundForm, setRoundForm] = useState({
    name: "",
    periodLabel: "",
    startDate: "",
    endDate: "",
    status: "draft",
  });
  const [respForm, setRespForm] = useState({
    employeeId: "",
    npsScore: "",
    esiScore: "",
    comment: "",
  });

  const createRoundMutation = useMutation({
    mutationFn: () =>
      createSurveyRound({
        name: roundForm.name,
        periodLabel: roundForm.periodLabel,
        startDate: roundForm.startDate || null,
        endDate: roundForm.endDate || null,
        status: roundForm.status as never,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hrms-survey-rounds"] });
      setRoundOpen(false);
      setRoundForm({ name: "", periodLabel: "", startDate: "", endDate: "", status: "draft" });
      toast({ title: "Survey round created" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not create", description: e.message, variant: "destructive" }),
  });

  const openRoundMutation = useMutation({
    mutationFn: (id: number) => updateSurveyRound(id, { status: "open" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hrms-survey-rounds"] });
      toast({ title: "Round opened for responses" });
    },
  });

  const respondMutation = useMutation({
    mutationFn: () =>
      submitResponse({
        roundId: current!.id,
        sectionAnswers,
        employeeId: respForm.employeeId ? Number(respForm.employeeId) : null,
        npsScore: respForm.npsScore ? Number(respForm.npsScore) : null,
        esiScore: respForm.esiScore ? Number(respForm.esiScore) : null,
        comment: respForm.comment || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hrms-survey-rounds"] });
      qc.invalidateQueries({ queryKey: ["hrms-survey-dept"] });
      qc.invalidateQueries({ queryKey: ["hrms-survey-outstanding"] });
      qc.invalidateQueries({ queryKey: ["hrms-survey-sections"] });
      qc.invalidateQueries({ queryKey: ["hrms-dashboard"] });
      setSectionAnswers({});
      setRespondOpen(false);
      setRespForm({ employeeId: "", npsScore: "", esiScore: "", comment: "" });
      toast({ title: "Response recorded" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not record", description: e.message, variant: "destructive" }),
  });

  const trend = useMemo(
    () =>
      (rounds ?? []).map((r) => ({
        period: r.periodLabel,
        ENP: r.nps,
        // ESI is 1–5; scaled to share the 0–100 axis, same as the original.
        "ESI ×20": r.esi != null ? Math.round(r.esi * 20) : null,
      })),
    [rounds],
  );

  const openRound = current?.status === "open" ? current : (rounds ?? []).find((r) => r.status === "open");

  /**
   * Rounds resolve by name or by period label, since a spreadsheet of last
   * year's results is as likely to say "2025 H2" as to repeat the round's
   * full name.
   */
  const roundLookup = useMemo(
    () => makeLookup(rounds, (r) => [r.name, r.periodLabel], "Survey round"),
    [rounds],
  );
  const employeeLookup = useMemo(
    () =>
      makeLookup(employees, (e) => [e.empCode, e.nric, e.fullName], "Employee"),
    [employees],
  );

  return (
    <div className="p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Star className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Employee Satisfaction</h1>
          <Badge variant="outline" className="text-[10px]">
            HRMS
          </Badge>
        </div>
        <div className="flex gap-2 flex-wrap">
          {openRound && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={!canWrite}
              onClick={() => {
                setSelectedId(openRound.id);
                setRespondOpen(true);
              }}
            >
              <Send className="w-4 h-4" /> Record Response
            </Button>
          )}
          {mayImport && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="w-4 h-4" /> Import
            </Button>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => setRoundOpen(true)}>
            <Plus className="w-4 h-4" /> New Round
          </Button>
        </div>
      </div>

      {/* Confidentiality is a property of the system, not a convention —
          state it where the people running the survey will see it. */}
      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
        <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <div>
          <p className="font-medium">Respondent confidentiality</p>
          <p className="text-muted-foreground mt-0.5">
            Department scores are withheld wherever a department returned fewer
            than {MIN_REPORTABLE_RESPONSES} responses — with only two or three
            answers a "team score" effectively identifies individuals. The
            suppression is enforced by the server, not just hidden in this page.
            Comments are always shown detached from who wrote them.
          </p>
        </div>
      </div>

      {current && (
        <>
          <div className="flex items-center gap-2 flex-wrap">
            <Select
              value={String(current.id)}
              onValueChange={(v) => setSelectedId(Number(v))}
            >
              <SelectTrigger className="h-9 w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(rounds ?? [])
                  .slice()
                  .reverse()
                  .map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.periodLabel} — {r.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Badge variant="outline" className="text-[10px]">
              {current.status}
            </Badge>
            {current.source === "recorded" && (
              <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                <Info className="w-3 h-3" />
                Historical figure — individual responses were not captured
              </span>
            )}
            {current.status === "draft" && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => openRoundMutation.mutate(current.id)}
              >
                Open for responses
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <Tile
              label="ENP Score"
              value={current.nps ?? "—"}
              sub="Traditional eNPS (−100 to 100)"
              tone={
                (current.nps ?? 0) >= 50
                  ? "text-emerald-600"
                  : (current.nps ?? 0) >= 0
                    ? "text-amber-600"
                    : "text-rose-600"
              }
            />
            <Tile
              label="ESI Score"
              value={current.esi != null ? current.esi.toFixed(1) : "—"}
              sub="out of 5.0"
            />
            <Tile label="Respondents" value={current.responses || current.recordedRespondents || 0} />
            <Tile
              label="Response Rate"
              value={current.responseRate != null ? `${current.responseRate}%` : "—"}
              sub="of active workforce"
            />
            <Tile label="Promoters" value={current.promoters} tone="text-emerald-600" />
            <Tile label="Detractors" value={current.detractors} tone="text-rose-600" />
          </div>
        </>
      )}

      <SatisfactionSections
        scores={sectionsQuery.data}
        loading={!!current && sectionsQuery.isPending}
        error={sectionsQuery.isError}
        retry={() => { void sectionsQuery.refetch(); }}
      />

      <div className="bg-card border rounded-lg p-4">
        <div className="flex items-center gap-2 mb-3">
          <TrendingUp className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold">ENP and ESI Trend Over Time</h2>
        </div>
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart data={trend}>
              {/* The shared palette and tooltip, not a private pair of hex
                  values: this chart plots the same two measures as the one on
                  the HRMS dashboard, and the two were drawn in different
                  colours. The literals it used were also fixed across themes,
                  so they were tuned for neither. */}
              <CartesianGrid {...gridStyle} vertical={false} />
              <XAxis dataKey="period" tick={{ fontSize: 10 }} />
              <YAxis domain={[50, 100]} tick={{ fontSize: 10 }} />
              <RTooltip contentStyle={tooltipStyle} />
              <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11 }} />
              <Line
                type="monotone"
                dataKey="ENP"
                stroke={palette[0]}
                strokeWidth={2}
                dot={{ r: 3 }}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="ESI ×20"
                stroke={palette[1]}
                strokeWidth={2}
                dot={{ r: 3 }}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="border rounded-lg overflow-hidden">
          <div className="px-3 py-2 border-b bg-muted/40">
            <h3 className="text-xs font-semibold">Scores by Department</h3>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Department</TableHead>
                <TableHead className="text-xs text-right">Responses</TableHead>
                <TableHead className="text-xs text-right">ENP</TableHead>
                <TableHead className="text-xs text-right">ESI</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(!byDept || byDept.length === 0) && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-xs py-6 text-muted-foreground">
                    No individual responses recorded for this round.
                  </TableCell>
                </TableRow>
              )}
              {(byDept ?? []).map((d, i) => (
                <TableRow key={i}>
                  <TableCell className="text-xs">{d.department ?? "—"}</TableCell>
                  <TableCell className="text-xs text-right tabular-nums">
                    {d.responses ?? "withheld"}
                  </TableCell>
                  <TableCell className="text-xs text-right tabular-nums">
                    {d.reportable ? (
                      d.nps ?? "—"
                    ) : (
                      <span
                        className="text-muted-foreground inline-flex items-center gap-1"
                        title={d.suppressedReason ?? ""}
                      >
                        <Lock className="w-3 h-3" /> withheld
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-right tabular-nums">
                    {d.reportable ? (d.esi?.toFixed(1) ?? "—") : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="border rounded-lg overflow-hidden">
          <div className="px-3 py-2 border-b bg-muted/40 flex items-center justify-between">
            <h3 className="text-xs font-semibold">Yet to Respond</h3>
            {outstanding && (
              <span className="text-[10px] text-muted-foreground">
                {outstanding.length} outstanding
              </span>
            )}
          </div>
          <div className="max-h-[300px] overflow-y-auto">
            {(!outstanding || outstanding.length === 0) && (
              <p className="text-center text-xs py-6 text-muted-foreground">
                {current?.status === "open"
                  ? "Everyone has responded."
                  : "Open a round to track outstanding responses."}
              </p>
            )}
            {(outstanding ?? []).map((e) => (
              <div
                key={e.id}
                className="px-3 py-1.5 border-b last:border-0 flex items-center gap-2 text-xs"
              >
                <span className="font-medium">{e.full_name}</span>
                <span className="text-[10px] text-muted-foreground ml-auto">
                  {e.department_name ?? "—"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* New round */}
      <Dialog open={roundOpen} onOpenChange={setRoundOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New Survey Round</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Name</Label>
              <Input
                className="h-9"
                placeholder="Employee Survey Dec 26"
                value={roundForm.name}
                onChange={(e) => setRoundForm({ ...roundForm, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Period Label</Label>
              <Input
                className="h-9"
                placeholder="Dec 26"
                value={roundForm.periodLabel}
                onChange={(e) =>
                  setRoundForm({ ...roundForm, periodLabel: e.target.value })
                }
              />
              <p className="text-[10px] text-muted-foreground">
                Short label used on the trend chart axis
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Start</Label>
                <Input
                  type="date"
                  className="h-9"
                  value={roundForm.startDate}
                  onChange={(e) =>
                    setRoundForm({ ...roundForm, startDate: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">End</Label>
                <Input
                  type="date"
                  className="h-9"
                  value={roundForm.endDate}
                  onChange={(e) =>
                    setRoundForm({ ...roundForm, endDate: e.target.value })
                  }
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRoundOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!roundForm.name || !roundForm.periodLabel}
              onClick={() => createRoundMutation.mutate()}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Record a response */}
      <Dialog open={respondOpen} onOpenChange={setRespondOpen}>
        <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record Response</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Employee</Label>
              <Select
                value={respForm.employeeId}
                onValueChange={(v) => setRespForm({ ...respForm, employeeId: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Anonymous" />
                </SelectTrigger>
                <SelectContent>
                  {(employees ?? []).map((e) => (
                    <SelectItem key={e.id} value={String(e.id)}>
                      {e.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                Leave blank for an anonymous response. Naming the employee only
                prevents double-counting and enables the department rollup — it
                is never shown against their score.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="survey-nps" className="text-xs">How likely are you to recommend this company as a place to work?</Label>
                <p className="text-xs text-muted-foreground">Advocacy &amp; Company Promotion · 0 (not at all likely) to 10 (extremely likely)</p>
                <Input
                  id="survey-nps"
                  type="number"
                  min="0"
                  max="10"
                  className="h-9"
                  value={respForm.npsScore}
                  onChange={(e) => setRespForm({ ...respForm, npsScore: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">ESI (1.0–5.0)</Label>
                <Input
                  type="number"
                  min="1"
                  max="5"
                  step="0.1"
                  className="h-9"
                  value={respForm.esiScore}
                  onChange={(e) => setRespForm({ ...respForm, esiScore: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-4 border-t pt-3">
              <p className="text-xs text-muted-foreground">Optional section questions · Rate each from 1 (least satisfied) to 5 (most satisfied). Leave unanswered if not applicable. Your NPS rating above also supplies Advocacy & Company Promotion.</p>
              {(["eNPS", "ESI"] as const).map((category) => <fieldset key={category} className="space-y-3">
                <legend className="text-sm font-semibold">{category}</legend>
                {SURVEY_SECTIONS.filter((s) => s.category === category).map((section) => section.questions.filter((q) => SECTION_QUESTIONS.some((item) => item.id === q.id)).map((question) => <div key={question.id} className="space-y-1">
                  <Label htmlFor={question.id} className="text-xs">{section.title}</Label>
                  <p id={`${question.id}-help`} className="text-xs text-muted-foreground">{question.label}</p>
                  <Select value={sectionAnswers[question.id]?.toString() ?? "unanswered"} onValueChange={(value) => setSectionAnswers((previous) => {
                    const next = { ...previous };
                    if (value === "unanswered") delete next[question.id]; else next[question.id] = Number(value);
                    return next;
                  })}>
                    <SelectTrigger id={question.id} aria-describedby={`${question.id}-help`} className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unanswered">Not answered</SelectItem>
                      {[1, 2, 3, 4, 5].map((rating) => <SelectItem key={rating} value={String(rating)}>{rating}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>))}
              </fieldset>)}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Comment</Label>
              <Textarea
                rows={3}
                value={respForm.comment}
                onChange={(e) => setRespForm({ ...respForm, comment: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRespondOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={!canWrite || respondMutation.isPending} onClick={() => respondMutation.mutate()}>
              Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {mayImport && (
        <SpreadsheetImportDialog
          title="Import Survey Responses"
          description="One row per response, naming the round it belongs to so a single file can cover several. Only an open round accepts responses, and an employee can answer a round once — both are reported per row rather than failing the file. Employee is optional: leave it blank for an anonymous response."
          fileName="HRMS_Survey_Response_Import_Template"
          columns={SURVEY_RESPONSE_IMPORT_COLUMNS}
          createRow={(v) =>
            submitResponse({
              roundId: roundLookup(v.round as string, { required: true })!,
              employeeId: employeeLookup(v.employee as string),
              npsScore: (v.npsScore as number) ?? null,
              esiScore: (v.esiScore as number) ?? null,
              comment: (v.comment as string) ?? null,
            })
          }
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() => {
            qc.invalidateQueries({ queryKey: ["hrms-survey-rounds"] });
            qc.invalidateQueries({ queryKey: ["hrms-dashboard"] });
            qc.invalidateQueries({ queryKey: ["hrms-survey-sections"] });
            qc.invalidateQueries({ queryKey: ["hrms-survey-dept"] });
            qc.invalidateQueries({ queryKey: ["hrms-survey-outstanding"] });
          }}
        />
      )}
    </div>
  );
}
