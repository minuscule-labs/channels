import { createRequire } from "node:module";
import { chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import type * as Pty from "node-pty";
import type { LocalTerminalSupport } from "./contracts.ts";

const require = createRequire(import.meta.url);
const UNAVAILABLE = "Native terminal adapter unavailable. Script-disabled updates do not build native adapters; this host needs a compatible prebuilt adapter. Other app features remain available.";

/** Loading the CLI/control host must never require optional native terminal support. */
export function terminalAdapter(): { support: LocalTerminalSupport; adapter?: typeof Pty } {
  if (process.platform === "win32") return { support: { state: "unavailable", message: "Local terminals currently require a POSIX execution host." } };
  try {
    const adapter = require("node-pty") as typeof Pty;
    if (typeof adapter?.spawn !== "function") throw new Error("Invalid native adapter");
    return { support: { state: "available" }, adapter };
  } catch {
    return { support: { state: "unavailable", message: UNAVAILABLE } };
  }
}

export function prepareTerminalHelper(): void {
  if (process.platform !== "darwin") return;
  try {
    const packageRoot = dirname(dirname(require.resolve("node-pty")));
    chmodSync(join(packageRoot, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"), 0o755);
  } catch { /* Creation reports a sanitized failure if a helper cannot execute. */ }
}
