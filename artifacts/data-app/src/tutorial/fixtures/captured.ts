import type { Routes } from "../sandbox-kit";
import type { SandboxRequest } from "../types";
import { ok } from "../sandbox-kit";

/** One read the real API answered while the dummy data was captured. */
export interface CapturedAnswer {
  path: string;
  /** Query parameters that answer depended on (empty ones left out). */
  query: Record<string, string>;
  body: unknown;
}

/**
 * Answers reads from the captured list. A request matches an answer with the
 * same path; when several answers share a path (a filter such as
 * `?exitType=resignation`), the one whose parameters all match wins, then the
 * one with the fewest parameters. Parameters that did not change the answer
 * (a year, a search box) are ignored, so the screens still load in a later
 * year.
 */
export class CapturedAnswers {
  private byPath = new Map<string, CapturedAnswer[]>();

  constructor(answers: CapturedAnswer[]) {
    for (const a of answers) {
      const list = this.byPath.get(a.path) ?? [];
      list.push(a);
      this.byPath.set(a.path, list);
    }
  }

  /** The captured answer for a request, as a fresh copy, or undefined. */
  find(req: Pick<SandboxRequest, "path" | "query">): unknown {
    const list = this.byPath.get(req.path);
    if (!list) return undefined;
    const fits = (a: CapturedAnswer) => Object.entries(a.query).every(([k, v]) => req.query.get(k) === v);
    const best =
      list.filter(fits).sort((a, b) => Object.keys(b.query).length - Object.keys(a.query).length)[0] ??
      [...list].sort((a, b) => Object.keys(a.query).length - Object.keys(b.query).length)[0];
    return structuredClone(best.body);
  }

  /** The body captured for `path` with no filter, for module fixtures that build on it. */
  body<T = unknown>(path: string): T {
    const found = this.find({ path, query: new URLSearchParams() });
    if (found === undefined) throw new Error(`Tutorial fixtures: nothing captured for ${path}`);
    return found as T;
  }

  register(routes: Routes): void {
    routes.add("GET", /^\/api\/.*$/, (req) => {
      const body = this.find(req);
      return body === undefined ? null : ok(body);
    });
  }
}
