import { Link } from "wouter";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const reasons: Record<string, string> = {
  check_75: "The development database location could not be verified.",
  check_76:
    "The test Vault failed to start, unseal or issue processor credentials.",
  check_77: "The synthetic database is missing its paired Vault storage or bootstrap. Restore the matching test Vault.",
  check_78: "The test OCR dependencies or English language checksum failed verification.",
  check_79: "The workflow processor exited during startup. Check its TLS and database role configuration.",
  check_80: "The test upload, extraction or authorised retrieval check failed.",
  check_81: "The private storage or encrypted file check failed.",
  check_82: "The department, administrator or document ticket check failed.",
  check_83: "Expired access was not denied.",
  check_84: "Revoked access was not denied.",
  check_85: "The missing key or key recovery check failed.",
  check_86: "The expected security audit events were not recorded.",
  starting:
    "The payroll test service is starting and checking private storage and access controls.",
  startup_failed:
    "The service could not start. Check the Replit web workflow log.",
  missing_dependency:
    "A required test service dependency is missing. Check the Replit web workflow log.",
  vault_install_failed:
    "The verified Vault installation failed. Check the Replit web workflow log.",
  certificate_error:
    "The secure connection to the payroll processor failed certificate verification.",
  enrollment_denied:
    "The test certificate is not authorised for this workspace.",
  processor_unavailable: "The isolated document processor is unreachable.",
  storage_unavailable: "The private payroll database is unavailable.",
  encryption_unavailable: "The encryption service failed its readiness check.",
  session: "The test session could not be opened or has expired.",
  route:
    "Replit did not return the payroll health check. Reopen the development preview and check your Replit sign-in.",
  timeout: "The payroll dashboard did not finish loading.",
  network: "The payroll service did not respond. Check your connection.",
};
const cards = [
  "Total Payroll Submissions",
  "Pending HOD Review",
  "Approved Departmental Summaries",
  "Returned Submissions",
  "Pending CEO Approval",
  "Approved Payroll",
];

export default function FtePreview({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const month = new URLSearchParams(location.search).get("month") || "";
  const source = /^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
    ? "/fte-lab/?month=" + month
    : "/fte-lab/";
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<
    "checking" | "opening" | "ready" | "failed"
  >("checking");
  const [reason, setReason] = useState("starting");
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const controller = new AbortController();
    const fail = (code: string) => {
      if (cancelled) return;
      window.clearTimeout(timer);
      setReason(code);
      setPhase("failed");
    };
    function receive(event: MessageEvent) {
      if (
        event.origin !== location.origin ||
        !frame.current ||
        event.source !== frame.current.contentWindow
      )
        return;
      if (event.data === "fte-lab-ready") {
        window.clearTimeout(timer);
        setPhase("ready");
      } else if (event.data === "fte-lab-expired") fail("session");
      else if (event.data === "fte-lab-offline") fail("processor_unavailable");
    }
    window.addEventListener("message", receive);
    async function check(n: number) {
      let code = "network";
      try {
        const response = await fetch("/fte-lab/healthz", {
          credentials: "same-origin",
          cache: "no-store",
          headers: attempt && n === 0 ? { "X-FTE-Retry": "1" } : {},
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(9000),
          ]),
        });
        if (!response.headers.get("content-type")?.includes("application/json"))
          return fail("route");
        const data = await response.json();
        if (cancelled) return;
        if (response.ok && data.status === "ready") {
          setPhase("opening");
          timer = window.setTimeout(() => fail("timeout"), 20000);
          return;
        }
        code = Object.hasOwn(reasons, data.status) ? data.status : "route";
      } catch {
        if (cancelled) return;
      }
      setReason(code);
      if (
        n >= 8 ||
        !["network", "starting", "processor_unavailable"].includes(code)
      )
        return fail(code);
      timer = window.setTimeout(
        () => void check(n + 1),
        Math.min(6000, (n + 1) * 1000),
      );
    }
    void check(0);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, [attempt]);
  return (
    <main className="w-full">
      {!embedded && (
        <div className="p-3">
          <Link href="/" className="text-sm underline">
            ← Back to app
          </Link>
        </div>
      )}
      <h1 className="px-5 py-3 text-xl font-semibold">
        FTE &amp; ICS Administration · Payroll Review &amp; Approval
      </h1>
      {phase !== "ready" && (
        <div className="space-y-5 px-5 py-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            {cards.map((title) => (
              <div
                key={title}
                className="rounded-lg border bg-card p-4 text-sm"
              >
                {title}
                <div
                  className="mt-2 text-xl text-muted-foreground"
                  aria-label="Unavailable"
                >
                  —
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              "Payroll Submissions",
              "Payroll Status Tracker",
              "Payroll Records & Archive",
            ].map((title) => (
              <Button key={title} disabled variant="outline">
                {title}
              </Button>
            ))}
          </div>
          <section
            role={phase === "failed" ? "alert" : "status"}
            className="space-y-3 rounded-lg border p-5"
          >
            <h2 className="font-semibold">
              {phase === "failed"
                ? "Payroll test service unavailable"
                : phase === "opening"
                  ? "Opening the test dashboard…"
                  : "Connecting to the payroll test service…"}
            </h2>
            {phase !== "opening" && <p>{reasons[reason]}</p>}
            <p className="text-sm text-muted-foreground">
              Document actions are locked. This workspace accepts synthetic
              reports only.
            </p>
            {phase === "failed" && (
              <Button
                onClick={() => {
                  setPhase("checking");
                  setReason("starting");
                  setAttempt((a) => a + 1);
                }}
              >
                Retry Connection
              </Button>
            )}
          </section>
        </div>
      )}
      {(phase === "ready" || phase === "opening") && (
        <iframe
          ref={frame}
          key={attempt}
          title="Payroll Review & Approval"
          className="w-full h-[85vh] border-0"
          hidden={phase !== "ready"}
          src={source}
        />
      )}
    </main>
  );
}
