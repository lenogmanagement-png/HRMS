import { readOdosSyncSettings } from "./odosSync";
import { logger } from "./logger";
import type {
  OdosContractOption,
  OdosSrfOption,
  IcpRevenueSource,
} from "@workspace/db/icp-srf";

/* ── Reads from ODOS (Contract Management) for the ICP link ───────────────
   ODOS serves them under /api/integrations/hrms/v1/icp/… on the same host as
   ODOS_SYNC_URL, authorized by ODOS_SYNC_SECRET as a bearer token (ODOS
   routes/hrmsIcp.ts). Nothing here writes to ODOS. A published ODOS on
   Autoscale may be asleep: the first call wakes it, hence the timeout. */

const TIMEOUT_MS = 20_000;

export class OdosReadError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

/** ODOS's web root, from ODOS_SYNC_URL, or null when the sync is not set up. */
export function odosOrigin(): string | null {
  const config = readOdosSyncSettings();
  if (!config.ok) return null;
  return new URL(config.settings.url).origin;
}

async function odosGet<T>(path: string): Promise<T> {
  const config = readOdosSyncSettings();
  if (!config.ok)
    throw new OdosReadError(
      `Contract Management is not connected: ${config.reason}`,
      503,
    );
  const url = new URL(`/api/integrations/hrms/v1/icp${path}`, config.settings.url);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${config.settings.secret}`,
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn({ err, path }, "ODOS ICP read failed");
    throw new OdosReadError(
      "Contract Management could not be reached. Try again in a moment.",
    );
  }
  if (res.status === 401)
    throw new OdosReadError(
      "Contract Management refused HRMS's key. Check ODOS_SYNC_SECRET is the same in both projects.",
    );
  if (res.status === 404 && path.startsWith("/srfs?"))
    throw new OdosReadError("This contract is no longer in Contract Management.", 404);
  if (!res.ok) {
    logger.warn({ status: res.status, path }, "ODOS ICP read answered");
    throw new OdosReadError(
      res.status === 404
        ? "Contract Management does not have the ICP link yet. Update ODOS first."
        : `Contract Management answered ${res.status}.`,
    );
  }
  return (await res.json()) as T;
}

export async function fetchOdosContracts() {
  return (await odosGet<{ contracts: OdosContractOption[] }>("/contracts")).contracts;
}

export async function fetchOdosSrfs(contractId: number) {
  return (
    await odosGet<{ srfs: OdosSrfOption[] }>(`/srfs?contractId=${contractId}`)
  ).srfs;
}

export interface OdosSrfSummary extends OdosSrfOption {
  revenue: number | null;
  revenueSource: IcpRevenueSource | null;
  miscRate: number;
  estimatedCost: number | null;
  estimatedTotalCost: number | null;
  poValue: number | null;
}

export async function fetchOdosSrfSummaries(ids: number[]) {
  if (!ids.length) return [];
  return (
    await odosGet<{ srfs: OdosSrfSummary[] }>(
      `/srfs/summary?ids=${[...new Set(ids)].join(",")}`,
    )
  ).srfs;
}
