import type { TargetSpec } from "./types";

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** Visible text plus what is typed in any field inside (editable tables show names in inputs). */
function textOf(el: Element): string {
  let out = el.textContent ?? "";
  if (el.querySelector("input, textarea")) {
    for (const f of Array.from(el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"))) out += ` ${f.value}`;
  }
  return out.toLowerCase();
}

/** The first visible element a step points at, or null when it is not on screen. */
export function findTarget(spec: TargetSpec | undefined): Element | null {
  if (!spec) return null;
  if (Array.isArray(spec)) {
    for (const alt of spec) {
      const el = findTarget(alt);
      if (el) return el;
    }
    return null;
  }
  const selector = typeof spec === "string" ? spec : spec.selector;
  const text = typeof spec === "string" ? null : spec.text.toLowerCase();
  let nodes: Element[];
  try {
    nodes = Array.from(document.querySelectorAll(selector));
  } catch {
    return null;
  }
  // With text, the innermost match is the control itself; its ancestors
  // contain the same text too, so take the smallest visible one.
  let best: Element | null = null;
  let bestArea = Infinity;
  for (const el of nodes) {
    if (el.closest("[data-tutorial-ui]")) continue;
    if (text && !textOf(el).includes(text)) continue;
    if (!visible(el)) continue;
    if (!text) return el;
    const r = el.getBoundingClientRect();
    if (r.width * r.height < bestArea) {
      best = el;
      bestArea = r.width * r.height;
    }
  }
  if (best && typeof spec !== "string" && spec.then) {
    return Array.from(best.querySelectorAll(spec.then)).find(visible) ?? null;
  }
  return best;
}

/** True when an element matching the spec is on screen. */
export function exists(spec: TargetSpec): boolean {
  return findTarget(spec) !== null;
}

/** Current URL query parameter, read live (wouter's location has no query). */
export function queryParam(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}
