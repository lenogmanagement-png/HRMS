import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Send, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";
import {
  fetchOdosSyncStatus,
  odosSyncQueryKey,
  resendAllToOdos,
  testOdosSync,
} from "@/lib/external-manpower-api";
import { OdosImportDialog } from "@/components/odos-import-dialog";

const dot = "inline-block h-2 w-2 shrink-0 rounded-full";

/**
 * Whether ODOS is receiving the changes made here. Everyone in the module sees
 * the state; super admins also see why it is failing and can test or resend.
 */
export function OdosSyncStatus() {
  const { user } = useAuth();
  const admin = user?.role === "super_admin";
  const { toast } = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const { data, error } = useQuery({
    queryKey: odosSyncQueryKey,
    queryFn: fetchOdosSyncStatus,
    refetchInterval: 30_000,
  });
  // Say so rather than vanish: a missing line looks like a missing feature.
  if (error)
    return (
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-1 text-xs">
        <span className={`${dot} bg-slate-400`} aria-hidden />
        <span className="font-medium">Couldn't check the ODOS link</span>
        <span className="text-muted-foreground">{error.message}</span>
      </div>
    );
  if (!data) return null;

  const [color, label] = !data.configured
    ? ["bg-slate-400", "ODOS link not set up"]
    : data.failing
      ? [
          "bg-red-500",
          `ODOS is not receiving: ${data.pending} change${data.pending === 1 ? "" : "s"} waiting`,
        ]
      : data.pending
        ? [
            "bg-amber-500",
            `Sending ${data.pending} change${data.pending === 1 ? "" : "s"} to ODOS…`,
          ]
        : ["bg-emerald-500", "In sync with ODOS"];
  const detail = !data.configured
    ? data.configError
    : data.failing || data.pending
      ? data.lastError &&
        `${data.lastError}${data.nextRetryAt ? ` · next try ${new Date(data.nextRetryAt).toLocaleTimeString()}` : ""}`
      : data.lastDeliveredAt &&
        `Last sent ${new Date(data.lastDeliveredAt).toLocaleString()}`;

  async function run(action: () => Promise<string>) {
    setBusy(true);
    try {
      toast({ title: await action() });
    } catch (e) {
      toast({
        title: "ODOS sync",
        description: e instanceof Error ? e.message : undefined,
        variant: "destructive",
      });
    } finally {
      await qc.invalidateQueries({ queryKey: odosSyncQueryKey });
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-muted/30 px-3 py-1 text-xs">
      <span className="flex items-center gap-2 font-medium" role="status">
        <span className={`${dot} ${color}`} aria-hidden />
        {label}
      </span>
      {detail && <span className="text-muted-foreground">{detail}</span>}
      {admin && (
        <span className="ml-auto flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={busy}
            onClick={() => setImporting(true)}
          >
            <Upload className="mr-1 h-3 w-3" />
            Import from ODOS
          </Button>
          {/* Always offered: when the link isn't set up, the test says why. */}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await testOdosSync();
                if (!r.ok) throw new Error(r.message);
                return r.message;
              })
            }
          >
            <RefreshCw className="mr-1 h-3 w-3" />
            Test connection
          </Button>
          {data.configured && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await resendAllToOdos();
                    return `${r.queued} record${r.queued === 1 ? "" : "s"} queued for ODOS`;
                  })
                }
              >
                <Send className="mr-1 h-3 w-3" />
                Send all again
              </Button>
            </>
          )}
        </span>
      )}
      {importing && <OdosImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}
