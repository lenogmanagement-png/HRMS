import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { z } from "zod/v4";
import { Button } from "@/components/ui/button";
import {
  ecsPath,
  postChecks,
  preChecks,
  processingChecks,
  type AuditPage,
  type NotificationInbox,
} from "@workspace/db/ecs-payroll";
import { ecsKey, ecsRequest } from "@/lib/ecs-payroll-api";
import { ErrorText, Panel } from "./shared";

const malaysiaTime = new Intl.DateTimeFormat("en-MY", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kuala_Lumpur",
});
const timeLabel = (value: string) =>
  `${malaysiaTime.format(new Date(value))} MYT`;
export const inboxKey = [...ecsKey, "notifications"];
export const payrollTaskTrackerTitle = "Payroll Task Tracker";
const inboxEntry = z.object({
  cycleId: z.number().int().positive(),
  contractNumber: z.string(),
  period: z.string(),
  message: z.string(),
});
const inboxResponse = z.object({
  unread: z.number().int().nonnegative(),
  notifications: z
    .array(
      inboxEntry.extend({
        id: z.number().int().positive(),
        createdAt: z.iso.datetime({ offset: true }),
        readAt: z.iso.datetime({ offset: true }).nullable(),
      }),
    )
    .nullish(),
  reminders: z
    .array(inboxEntry.extend({ section: z.enum(["pre", "post"]) }))
    .nullish(),
});

export function usePayrollInbox(enabled: boolean) {
  return useQuery({
    queryKey: inboxKey,
    queryFn: async () => {
      const result = inboxResponse.safeParse(
        await ecsRequest<unknown>("/notifications"),
      );
      if (!result.success)
        throw new Error("Payroll Task Tracker returned an invalid response.");
      return result.data;
    },
    // A web reload can reuse notification data from the older preview API.
    select: (inbox): NotificationInbox => ({
      ...inbox,
      notifications: inbox.notifications ?? [],
      reminders: inbox.reminders ?? [],
    }),
    enabled,
    refetchInterval: 30_000,
  });
}

export function Inbox({ canWrite }: { canWrite: boolean }) {
  const query = usePayrollInbox(true);
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function markRead(id?: number) {
    setBusy(true);
    setError(null);
    try {
      await ecsRequest(
        id === undefined ? "/notifications/read" : `/notifications/${id}/read`,
        "PUT",
      );
      await qc.invalidateQueries({ queryKey: inboxKey });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title={payrollTaskTrackerTitle}>
      <ErrorText error={query.error ?? error} />
      {query.isPending && (
        <p className="text-sm text-muted-foreground">Loading payroll tasks…</p>
      )}
      {!query.error && query.data && (
        <>
          {query.data.reminders.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Due and overdue</h3>
              <ul className="divide-y">
                {query.data.reminders.map((reminder) => (
                  <li
                    key={`${reminder.cycleId}-${reminder.message}`}
                    className="py-2"
                  >
                    <Link
                      href={`${ecsPath}/cycle/${reminder.cycleId}#${reminder.section}`}
                      className="block text-sm hover:text-primary"
                    >
                      {reminder.message}
                      <ChevronRight className="ml-1 inline size-3" />
                      <span className="block text-xs text-muted-foreground">
                        {reminder.contractNumber} · {reminder.period}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm">
              <Bell className="size-4" />
              {query.data.unread} unread
            </p>
            {canWrite && query.data.unread > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void markRead()}
              >
                Mark all as read
              </Button>
            )}
          </div>
          {!query.data.notifications.length ? (
            <p className="text-sm text-muted-foreground">
              No payroll activity updates.
            </p>
          ) : (
            <ul className="divide-y">
              {query.data.notifications.map((notice) => (
                <li
                  key={notice.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <Link
                    href={`${ecsPath}/cycle/${notice.cycleId}#processing`}
                    className="group text-sm hover:text-primary"
                  >
                    <span className={notice.readAt ? "" : "font-semibold"}>
                      {notice.message}
                      <ChevronRight className="ml-1 inline size-3" />
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {notice.contractNumber} · {notice.period} ·{" "}
                      {timeLabel(notice.createdAt)}
                    </span>
                  </Link>
                  {canWrite && !notice.readAt && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void markRead(notice.id)}
                    >
                      Mark as read
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}

const checkLabels: Record<string, string> = {
  ...preChecks,
  ...processingChecks,
  ...postChecks,
};
function AuditValue({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">
        {value === null ? "—" : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

export function AuditTrail({ cycleId }: { cycleId?: number }) {
  const [stack, setStack] = useState<number[]>([]);
  const before = stack.at(-1);
  const query = useQuery({
    queryKey: [...ecsKey, "audit", cycleId, before],
    queryFn: () => {
      const params = new URLSearchParams();
      if (cycleId !== undefined) params.set("cycle", String(cycleId));
      if (before !== undefined) params.set("before", String(before));
      return ecsRequest<AuditPage>(`/audit?${params}`);
    },
    placeholderData: (previous) => previous,
  });
  return (
    <Panel
      title={
        cycleId
          ? "Payroll cycle audit history"
          : "Manpower and contract audit history"
      }
    >
      <ErrorText error={query.error} />
      {query.isPending && (
        <p className="text-sm text-muted-foreground">Loading audit history…</p>
      )}
      {query.data &&
        (query.data.entries.length ? (
          <>
            <ul className="divide-y">
              {query.data.entries.map((entry) => (
                <li key={entry.id} className="py-2">
                  <details>
                    <summary className="cursor-pointer text-sm">
                      <span className="font-medium capitalize">
                        {entry.action.replace(/([a-z])([A-Z])/g, "$1 $2")}
                      </span>{" "}
                      ·{" "}
                      {Object.hasOwn(checkLabels, entry.subject)
                        ? checkLabels[entry.subject]
                        : entry.subject}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {entry.actorName || `Account #${entry.actorId}`} ·{" "}
                        {timeLabel(entry.at)}
                      </span>
                    </summary>
                    {entry.reason && (
                      <p className="mt-2 whitespace-pre-wrap text-sm">
                        {entry.reason}
                      </p>
                    )}
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <AuditValue label="Previous" value={entry.oldValue} />
                      <AuditValue label="Recorded" value={entry.newValue} />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!stack.length || query.isPlaceholderData}
                onClick={() => setStack(stack.slice(0, -1))}
              >
                Newer entries
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!query.data.next || query.isPlaceholderData}
                onClick={() => {
                  if (query.data?.next) setStack([...stack, query.data.next]);
                }}
              >
                Older entries
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No audit entries.</p>
        ))}
    </Panel>
  );
}
