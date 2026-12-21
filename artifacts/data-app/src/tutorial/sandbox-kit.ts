/**
 * Building blocks for the tutorial's fake server.
 *
 * Each module's dummy data lives in its own `fixtures/<module>.ts` file and
 * registers the endpoints its screens call on a `Routes` table. Most screens
 * only need two shapes:
 *   - `json(path, body)`  a read-only answer (dashboards, summaries), and
 *   - `collection(base, rows)`  an in-memory list with create, read, update
 *      and delete, so the real screens behave as if a save worked.
 * Anything more particular is a plain `add(method, path, handler)`.
 *
 * Every registration is made again for each lesson run, from deep copies of
 * the fixtures, so one run's changes never leak into the next.
 */
import type { SandboxRequest } from "./types";

export type Json = Record<string, unknown>;

export interface SandboxResponse {
  status: number;
  body: unknown;
  /** Set for a file answer (a PDF or a spreadsheet): `body` is then sent as is. */
  contentType?: string;
  headers?: Record<string, string>;
}

export type Handler = (req: SandboxRequest, match: RegExpMatchArray) => SandboxResponse | null;

interface Route {
  method: string;
  path: RegExp;
  handle: Handler;
}

export const ok = (body: unknown): SandboxResponse => ({ status: 200, body });
export const created = (body: unknown): SandboxResponse => ({ status: 201, body });
export const noContent = (): SandboxResponse => ({ status: 204, body: null });
export const notFound = (what = "Record"): SandboxResponse => ({ status: 404, body: { error: `${what} not found` } });

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** A path with `:id` style parameters, or a ready regex. */
function toRegex(path: string | RegExp): RegExp {
  if (path instanceof RegExp) return path;
  const escaped = path
    .split("/")
    .map((part) => (part.startsWith(":") ? "([^/]+)" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("/");
  return new RegExp(`^${escaped}$`);
}

export interface CollectionOptions<T extends Json> {
  /** First id handed to a record created during the lesson. */
  firstNewId?: number;
  /** Fields a new record starts with before the request body is applied. */
  defaults?: (body: Json) => Json;
  /** Fields the server always works out itself, applied after the body. */
  derive?: (row: T, store: Collection<T>) => Json;
  /** Shape the list answer, e.g. to filter by a query parameter or paginate. */
  list?: (rows: T[], req: SandboxRequest) => unknown;
  /** Turns a stored row into what the API sends back. Default: the row. */
  view?: (row: T) => unknown;
  /** New records go first in the list, as the real API orders most lists. */
  newestFirst?: boolean;
  /** Which write methods update a record. Default PATCH and PUT. */
  updateMethods?: string[];
  /** Validate a create or update; return an error message to refuse it. */
  validate?: (row: T, req: SandboxRequest, store: Collection<T>) => string | null;
  /** Leave out the endpoints a screen never uses. */
  without?: ("list" | "get" | "create" | "update" | "delete")[];
}

/** An in-memory table behind one REST resource. */
export class Collection<T extends Json = Json> {
  rows: T[];
  nextId: number;
  constructor(
    rows: T[],
    readonly options: CollectionOptions<T>,
  ) {
    this.rows = structuredClone(rows);
    this.nextId = options.firstNewId ?? 990001;
  }

  find(id: number | string): T | undefined {
    return this.rows.find((r) => String(r.id) === String(id));
  }

  view(row: T): unknown {
    return this.options.view ? this.options.view(row) : row;
  }

  create(body: Json): T {
    const now = nowIso();
    const row = {
      ...(this.options.defaults?.(body) ?? {}),
      ...body,
      id: this.nextId++,
      createdAt: now,
      updatedAt: now,
    } as unknown as T;
    Object.assign(row, this.options.derive?.(row, this) ?? {});
    if (this.options.newestFirst === false) this.rows.push(row);
    else this.rows.unshift(row);
    return row;
  }

  update(row: T, body: Json): T {
    const { id: _id, createdAt: _c, ...rest } = body;
    Object.assign(row, rest, { updatedAt: nowIso() });
    Object.assign(row, this.options.derive?.(row, this) ?? {});
    return row;
  }

  remove(id: number | string): void {
    this.rows = this.rows.filter((r) => String(r.id) !== String(id));
  }
}

export class Routes {
  private routes: Route[] = [];

  add(method: string, path: string | RegExp, handle: Handler): this {
    this.routes.push({ method, path: toRegex(path), handle });
    return this;
  }

  /** A fixed answer to a GET (a fresh copy each time). */
  json(path: string | RegExp, body: unknown): this {
    return this.add("GET", path, () => ok(structuredClone(body)));
  }

  /** A GET worked out on each request. */
  get(path: string | RegExp, body: (req: SandboxRequest, m: RegExpMatchArray) => unknown): this {
    return this.add("GET", path, (req, m) => ok(body(req, m)));
  }

  /** Register list, read, create, update and delete for `base` and `base/:id`. */
  collection<T extends Json>(base: string, rows: T[], options: CollectionOptions<T> = {}): Collection<T> {
    const store = new Collection<T>(rows, options);
    const skip = new Set(options.without ?? []);
    const item = toRegex(`${base}/:id`);
    const refuse = (msg: string): SandboxResponse => ({ status: 400, body: { error: msg } });
    if (!skip.has("list")) {
      this.add("GET", base, (req) =>
        ok(options.list ? options.list(store.rows, req) : store.rows.map((r) => store.view(r))),
      );
    }
    if (!skip.has("get")) {
      this.add("GET", item, (_req, m) => {
        const row = store.find(m[1]);
        return row ? ok(store.view(row)) : notFound();
      });
    }
    if (!skip.has("create")) {
      this.add("POST", base, (req) => {
        const row = store.create(req.body ?? {});
        const error = options.validate?.(row, req, store) ?? null;
        if (error) {
          store.remove(row.id as number);
          return refuse(error);
        }
        return created(store.view(row));
      });
    }
    if (!skip.has("update")) {
      for (const method of options.updateMethods ?? ["PATCH", "PUT"]) {
        this.add(method, item, (req, m) => {
          const row = store.find(m[1]);
          if (!row) return notFound();
          const before = structuredClone(row);
          store.update(row, req.body ?? {});
          const error = options.validate?.(row, req, store) ?? null;
          if (error) {
            Object.keys(row).forEach((k) => delete (row as Json)[k]);
            Object.assign(row, before);
            return refuse(error);
          }
          return ok(store.view(row));
        });
      }
    }
    if (!skip.has("delete")) {
      this.add("DELETE", item, (_req, m) => {
        store.remove(m[1]);
        return noContent();
      });
    }
    return store;
  }

  handle(req: SandboxRequest): SandboxResponse | null {
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const m = req.path.match(route.path);
      if (!m) continue;
      const res = route.handle(req, m);
      if (res) return res;
    }
    return null;
  }
}

/** Who the lesson runs as, for screens that stamp "recorded by" on a row. */
export interface SandboxContext {
  user: Json;
  userName: string;
  /** The lesson being played, for modules whose data depends on the role it teaches. */
  lessonId: string;
}
