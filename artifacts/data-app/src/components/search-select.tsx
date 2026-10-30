import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface SearchSelectOption {
  value: number;
  label: string;
  /** A second, quieter line: IC, position, and so on. Also searched. */
  detail?: string;
  /** Shown instead of being selectable, with the reason. */
  disabledReason?: string | null;
}

/**
 * A dropdown with a search box, for picking one person from a long list.
 * Type to narrow the list; ↓ moves into it, Enter picks the first match.
 */
export function SearchSelect({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder = "Search…",
  emptyText = "No matches.",
  clearable = false,
  disabled = false,
  invalid = false,
  ariaLabel,
}: {
  options: SearchSelectOption[];
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Offer "None" to clear the choice. */
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The menu focuses itself as it opens; take focus back for the search box
  // straight after, or typed letters would jump between items instead.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);
  const selected = options.find((o) => o.value === value) ?? null;
  const shown = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(q),
    );
  }, [options, query]);
  const pick = (next: number | null) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setQuery("");
      }}
    >
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          className={`flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border bg-background px-3 text-left text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${invalid ? "border-destructive" : "border-input"}`}
        >
          <span
            className={`min-w-0 truncate ${selected ? "" : "text-muted-foreground"}`}
          >
            {selected ? (
              <>
                {selected.label}
                {selected.detail && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {selected.detail}
                  </span>
                )}
              </>
            ) : (
              placeholder
            )}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-[16rem] p-0"
      >
        <div className="border-b p-2">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-8 pl-7 text-sm"
              onKeyDown={(e) => {
                // Letters belong to the search box, not the menu's
                // jump-to-item shortcut.
                e.stopPropagation();
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  listRef.current
                    ?.querySelector<HTMLElement>(
                      '[role="menuitem"]:not([data-disabled])',
                    )
                    ?.focus();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const first = shown.find((o) => !o.disabledReason);
                  if (first) pick(first.value);
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
            />
          </div>
        </div>
        <div ref={listRef} className="max-h-64 overflow-y-auto p-1">
          {clearable && value !== null && !query && (
            <DropdownMenuItem
              className="gap-2 text-muted-foreground"
              onSelect={() => pick(null)}
            >
              <X className="h-3.5 w-3.5" /> None
            </DropdownMenuItem>
          )}
          {shown.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              {emptyText}
            </p>
          ) : (
            shown.map((o) => (
              <DropdownMenuItem
                key={o.value}
                disabled={!!o.disabledReason}
                onSelect={() => pick(o.value)}
                className="items-start gap-2"
              >
                <Check
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${o.value === value ? "opacity-100" : "opacity-0"}`}
                />
                <span className="min-w-0">
                  <span className="block truncate">{o.label}</span>
                  {(o.detail || o.disabledReason) && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {[o.detail, o.disabledReason].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
            ))
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
