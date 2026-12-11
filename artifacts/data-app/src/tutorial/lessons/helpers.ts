import type { LessonStep, Text } from "../types";

export const t = (en: string, ms: string): Text => ({ en, ms });

/** Upper-cased, trimmed text, for comparing what a learner typed. */
export const norm = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase();

/** A step the learner reads and moves on from with Next. */
export function readStep(id: string, title: Text, body: Text, extra: Partial<LessonStep> = {}): LessonStep {
  return { id, title, body, check: { kind: "next" }, ...extra };
}

/** A step that passes once the learner is on a page matching `path`. */
export function goStep(id: string, title: Text, body: Text, path: RegExp, extra: Partial<LessonStep> = {}): LessonStep {
  return { id, title, body, check: { kind: "route", path }, ...extra };
}

/** Builds the error list a request check returns: one entry per failed rule. */
export function rules(...checks: [boolean, Text][]): Text[] {
  return checks.filter(([okay]) => !okay).map(([, message]) => message);
}

/** Text of the visible element matching `selector`, or "" when none is. */
export function visibleText(selector: string): string {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el.innerText ?? "";
  }
  return "";
}

/** True when a tab whose label starts with `label` is the selected one. */
export function tabSelected(label: string): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]')).some((el) =>
    (el.innerText ?? "").trim().toLowerCase().startsWith(label.toLowerCase()),
  );
}

/** Text of the open dialog, or "" when none is open. */
export function dialogText(): string {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]'))
    .filter((el) => !el.closest("[data-tutorial-ui]"))
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    })
    .map((el) => el.innerText ?? "")
    .join("\n");
}
