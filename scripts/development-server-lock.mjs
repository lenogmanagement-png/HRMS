import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  openSync,
  writeFileSync,
  closeSync,
  readFileSync,
  readlinkSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const lockRoot = fileURLToPath(
  new URL("../.local/development-server-locks/", import.meta.url),
);

function readProc(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

const bootId = readProc("/proc/sys/kernel/random/boot_id")?.trim();

function processStart(pid) {
  const stat = readProc(`/proc/${pid}/stat`);
  const fields = stat?.slice(stat.lastIndexOf(")") + 2).split(" ");
  return fields && fields[0] !== "Z" ? fields[19] : undefined;
}

/** Serialise startup/builds for one project and port. Duplicate workflows wait
 * for the owner and take over if it exits; stopping a waiter never stops the
 * owner. In particular, checking a free port alone cannot prevent two Run
 * actions from both starting a server at the same time. */
export async function acquireDevelopmentServerLock(appRoot, port) {
  mkdirSync(lockRoot, { recursive: true, mode: 0o700 });
  const key = createHash("sha256")
    .update(`${appRoot}:${port}`)
    .digest("hex")
    .slice(0, 24);
  const lockFile = path.join(lockRoot, `${key}.json`);
  const token = randomUUID();
  let ownsLock = false;
  let waitingMessageShown = false;
  const stopWaiting = () => {
    if (!ownsLock) process.exit(0);
  };
  process.on("SIGINT", stopWaiting);
  process.on("SIGTERM", stopWaiting);
  const alive = ({ pid, ownerBootId, ownerStart }) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
    } catch (error) {
      return error.code === "EPERM";
    }
    if (!bootId) return true;
    const start = processStart(pid);
    if (!start) return false;
    if (ownerBootId && ownerStart)
      return ownerBootId === bootId && ownerStart === start;

    // Locks written by older launchers only recorded a PID. Check that it
    // still belongs to a project launcher, including when Linux reuses it
    // for a thread whose command line is inherited from its parent.
    const status = readProc(`/proc/${pid}/status`);
    if (Number(status?.match(/^Tgid:\s+(\d+)$/m)?.[1]) !== pid) return false;
    const script = readProc(`/proc/${pid}/cmdline`)?.split("\0")[1];
    if (!script) return false;
    try {
      const cwd = readlinkSync(`/proc/${pid}/cwd`);
      return path.resolve(cwd, script) === path.join(appRoot, "scripts/dev.mjs");
    } catch {
      return false;
    }
  };
  const release = () => {
    if (!ownsLock) return;
    try {
      if (JSON.parse(readFileSync(lockFile, "utf8")).token === token)
        unlinkSync(lockFile);
    } catch (error) {
      if (error.code !== "ENOENT")
        console.error("Could not release development startup lock.");
    }
    ownsLock = false;
  };
  while (true) {
    try {
      const fd = openSync(lockFile, "wx", 0o600);
      try {
        writeFileSync(
          fd,
          JSON.stringify({
            pid: process.pid,
            ownerBootId: bootId,
            ownerStart: processStart(process.pid),
            token,
            appRoot,
            port,
          }),
        );
      } finally {
        closeSync(fd);
      }
      ownsLock = true;
      process.once("exit", release);
      process.removeListener("SIGINT", stopWaiting);
      process.removeListener("SIGTERM", stopWaiting);
      return release;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    let stale = false;
    let previous;
    try {
      previous = readFileSync(lockFile, "utf8");
      try {
        stale = !alive(JSON.parse(previous));
      } catch {
        // Another launcher may have just created the file before writing it.
        stale = Date.now() - statSync(lockFile).mtimeMs > 5000;
      }
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (stale) {
      try {
        // Do not remove a replacement lock installed while we inspected it.
        if (readFileSync(lockFile, "utf8") === previous) unlinkSync(lockFile);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      continue;
    }
    if (!waitingMessageShown) {
      console.log(
        `Another workflow owns ${path.basename(appRoot)} on port ${port}. Reusing it; this workflow will take over if it stops.`,
      );
      waitingMessageShown = true;
    }
    await setTimeout(300);
  }
}
