# [Project name]

_Replace the heading above with the project's name, and this line with one sentence describing what this app does for users._

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

- **ICP to ODOS SRF link** (15 Dec 2026, rules in `lib/db/src/icp-srf.ts`). A payroll category can be mapped to an ODOS contract (Reference Lists). The SRF is chosen in the first step of + New payroll (contract, reference, month, then Single or Multiple manpower): in a mapped category HR picks one of that contract's Daily Manpower SRFs or chooses No SRF and types a reference. A single manpower with an SRF is saved as a payroll group of one, since the link sits on the group. An SRF that already has ICP payroll needs HR to confirm an additional payment. Every payroll write runs through `payrollTransaction`, which queues changed per SRF totals (`lib/icpSrfSync.ts`, `icp_srf_sync_state`) into the ODOS outbox as `icp_srf_cost.upserted`; a 10 minute reconcile catches anything else. Reviewer, Approver and HR see an SRF margin panel on the batch (not printed). Needs `ODOS_SYNC_URL` and `ODOS_SYNC_SECRET`, as the External Manpower push does.

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
