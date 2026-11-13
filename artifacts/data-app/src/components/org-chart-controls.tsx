import { useEffect, useState, type ReactNode } from "react";

/** Keep the chart close to the top on small screens; all existing controls remain available. */
export function OrgChartControls({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(
    () => window.matchMedia("(min-width: 640px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width: 640px)");
    const change = () => setOpen(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      data-org-controls={label}
    >
      <summary className="cursor-pointer rounded-lg border bg-card px-3 py-2 text-sm font-medium sm:hidden">
        {label}
      </summary>
      {children}
    </details>
  );
}
