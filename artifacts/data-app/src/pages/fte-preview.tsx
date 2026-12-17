import { useState } from "react";
import { Link } from "wouter";
import { DepartmentPicker } from "@/components/fte-permissions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

const samples = [
  "Operations",
  "Engineering",
  "Finance",
  "Project",
  "Sales",
].map((name, index) => ({
  name,
  id: index + 1,
  ref: "DEMO-202612-0" + (index + 1),
  total: ["86,230.00", "74,200.50", "52,990.00", "68,450.20", "43,140.00"][
    index
  ],
}));
const storageKey = "fte-demo-departments";
function initialIds(): number[] {
  try {
    const ids = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(ids))
      return samples.filter((d) => ids.includes(d.id)).map((d) => d.id);
  } catch {}
  return [1, 2, 3];
}

export default function FtePreview() {
  const [ids, setIds] = useState(initialIds);
  const [results, setResults] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<number>();
  const [reason, setReason] = useState("");
  const [url, setUrl] = useState("");
  const assigned = samples.filter((d) => ids.includes(d.id));
  const pending = assigned.filter((d) => !results[d.id]);
  const row = pending.find((d) => d.id === open);
  function change(next: number[]) {
    setIds(next);
    sessionStorage.setItem(storageKey, JSON.stringify(next));
  }
  function close() {
    URL.revokeObjectURL(url);
    setUrl("");
    setOpen(undefined);
    setReason("");
  }
  async function preview(d: (typeof samples)[number]) {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF();
    pdf
      .setFontSize(12)
      .text("SAMPLE ONLY    /    FTE & ICS    /    " + d.ref, 20, 25);
    pdf.setFontSize(24).text(d.name, 20, 53);
    pdf
      .setFontSize(14)
      .text(
        [
          "Payroll month    December 2026",
          "Total nett wages    RM " + d.total,
          "Prepared by    Demo Initiator",
          "Review status    Pending HOD review",
        ],
        20,
        75,
        { lineHeightFactor: 2 },
      );
    setUrl(URL.createObjectURL(pdf.output("blob")));
    setOpen(d.id);
  }
  function finish(message: string) {
    if (row) setResults({ ...results, [row.id]: message });
    close();
  }
  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <Link href="/" className="text-sm underline">
        ← Back to app
      </Link>
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          FTE &amp; ICS Administration · Development preview
        </p>
        <h1 className="text-3xl font-semibold">HOD Review Inbox</h1>
        <p className="text-sm text-muted-foreground">
          Sample data only. Assignments stay in this tab. Reviews reset on
          reload. No live permissions or payroll records change.
        </p>
      </header>
      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">HOD Reviewer · Department assignment</h2>
        <DepartmentPicker
          departments={samples}
          ids={ids}
          disabled={false}
          onChange={change}
        />
        <p className="text-sm text-muted-foreground">
          Add or remove a department to update the inbox. Manage real
          assignments under Admin → Users → Edit User.
        </p>
      </section>
      <section className="rounded-xl border bg-card">
        <div className="flex items-center justify-between p-4">
          <h2 className="font-semibold">Pending reviews ({pending.length})</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              change([1, 2, 3]);
              setResults({});
            }}
          >
            Reset preview
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted">
              <tr>
                {[
                  "Payroll month",
                  "Department",
                  "Total nett wages (RM)",
                  "Submission reference",
                  "Submitted by",
                  "Submission date",
                  "Review status",
                  "Actions",
                ].map((h) => (
                  <th className="p-3 font-medium" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pending.map((d) => (
                <tr className="border-t" key={d.id}>
                  <td className="p-3">Dec 2026</td>
                  <td className="p-3 font-medium">{d.name}</td>
                  <td className="p-3 tabular-nums">{d.total}</td>
                  <td className="p-3">{d.ref}</td>
                  <td className="p-3">Demo Initiator</td>
                  <td className="p-3">16 Dec 2026</td>
                  <td className="p-3">Pending</td>
                  <td className="p-3">
                    <Button size="sm" onClick={() => preview(d)}>
                      Open PDF
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!pending.length && (
          <p className="p-4">
            No pending reviews for the selected departments.
          </p>
        )}
        {assigned
          .filter((d) => results[d.id])
          .map((d) => (
            <p key={d.id} className="border-t p-4 text-sm">
              {d.name} · {results[d.id]}
            </p>
          ))}
      </section>
      <Dialog
        open={!!row}
        onOpenChange={(v) => {
          if (!v) close();
        }}
      >
        <DialogContent className="max-h-[95vh] max-w-3xl overflow-auto">
          <DialogTitle>
            {row?.name} · RM {row?.total}
          </DialogTitle>
          {url && (
            <iframe
              className="h-[48vh] w-full"
              src={url}
              title="Sample payroll PDF"
            />
          )}
          <textarea
            className="rounded border p-2 text-sm"
            placeholder="Comments required for return"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => finish("Reviewed and forwarded")}>
              Reviewed &amp; Forward
            </Button>
            <Button
              variant="destructive"
              disabled={!reason.trim()}
              onClick={() => finish("Returned to initiator · " + reason.trim())}
            >
              Reject &amp; Return
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
