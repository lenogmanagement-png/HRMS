import type { ReactNode } from "react";
import { FileSignature } from "lucide-react";

// The page frame every FTE & ICS screen shares, in the same template as the
// HR Administration pages (Independent Contractor Payroll): a small module
// label, the title with its icon, one line of description, then the content.
export function FtePage({
  title = "Payroll Review & Approval",
  description = "HR uploads each department's Infotech payroll Excel, the department reviewer signs it, and the CEO approves each company's monthly report.",
  actions,
  children,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-[1720px] px-5 py-5 sm:px-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground mb-1">
            FTE &amp; ICS Administration
          </p>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <FileSignature className="h-5 w-5 text-primary" />
            {title}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">{description}</p>
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}

export function FteNotice({
  title,
  children,
  role = "status",
}: {
  title?: string;
  children: ReactNode;
  role?: "status" | "alert";
}) {
  return (
    <section
      role={role}
      className="rounded-lg border border-card-border bg-card p-5 space-y-3 text-sm"
    >
      {title && <h2 className="text-base font-semibold">{title}</h2>}
      {children}
    </section>
  );
}
