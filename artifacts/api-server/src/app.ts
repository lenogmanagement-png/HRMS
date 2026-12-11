import { ecsPath } from "@workspace/db/ecs-payroll";
import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { attachUser } from "./middlewares/auth";
import { tutorialWriteGuard } from "./middlewares/tutorial";

const app: Express = express();

// Replit sits behind a reverse proxy — without this, req.ip returns the
// proxy's internal address for every request, which would make IP-based
// login blocking meaningless (every client would appear to share one IP).
app.set("trust proxy", true);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// `credentials: true` + reflecting the request origin (rather than "*") is
// required for the session cookie to be sent on cross-origin requests
// (e.g. the Vite dev server on a different port than the API in dev).
app.use(cors({ origin: true, credentials: true }));
app.use("/api/hrms/survey", express.json({ limit: "1mb" }));
app.use(
  "/api/hr-administration/payroll/import",
  express.json({ limit: "8mb" }),
);
app.use(
  "/api/hr-administration/payroll/batches",
  express.json({ limit: "1mb" }),
);
app.use("/api/admin/users", express.json({ limit: "512kb" }));
app.use("/api/admin/odos-sync/import", express.json({ limit: "2mb" }));
const defaultJson = express.json();
const ecsLargeBody = new RegExp(
  `^/api${ecsPath}/(?:import/[^/]+|manpower/effective-date|cycles/[^/]+/actions)/?$`,
  "i",
);
app.use((req, res, next) => {
  // The ECS parsers for larger requests run behind module authorization.
  if (ecsLargeBody.test(req.path)) return next();
  return defaultJson(req, res, next);
});
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(attachUser);
// Refuses writes from a browser that is running the tutorial, before any
// route can act on them. See middlewares/tutorial.ts.
app.use(tutorialWriteGuard);

app.use("/api", router);

// Catches anything thrown or rejected inside a route handler that wasn't
// already turned into a res.status(...).json(...) response. Without this,
// Express 5 falls back to its own default error page, which returns HTML,
// not JSON — the frontend's fetch wrapper can't parse that, so every
// unhandled exception here (DB constraint errors, bad field access, etc.)
// showed up in the UI as a bare "Request failed (500)" with the real
// cause visible only in server logs. This puts the real message in the
// JSON response body too, so it reaches the toast the user actually sees.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    logger.error(
      { err, url: req.url, method: req.method },
      "Unhandled route error",
    );
    if (res.headersSent) return;
    // Drizzle wraps DB errors in a generic "Failed query: ... params: ..." message
    // and puts the actual Postgres reason (constraint violation, bad type, etc.)
    // on `.cause`. Without this, the toast shows the query instead of the reason.
    const cause =
      err instanceof Error && err.cause instanceof Error
        ? err.cause.message
        : null;
    const message =
      cause || (err instanceof Error ? err.message : "Internal server error");
    res.status(500).json({ error: message });
  },
);

export default app;
