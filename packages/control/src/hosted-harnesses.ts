import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import type { ServerHarness, ServerHarnessStatus } from "./shared-execution-contracts.ts";

export const serverHarnesses: readonly ServerHarness[] = ["codex", "claude-code", "pi"];
export type HarnessProbe = (harness: ServerHarness) => Promise<ServerHarnessStatus["status"]>;

// The adapter ships with Crew. Its CLI and login belong to the service account.
// Never run a browser-supplied command or inspect projects or credential files.
export async function probeServerHarness(harness: ServerHarness, path = process.env.PATH ?? ""): ReturnType<HarnessProbe> {
  const command = harness === "claude-code" ? "claude" : harness;
  for (const directory of path.split(delimiter).filter(isAbsolute)) {
    const executable = join(directory, command);
    try {
      await access(executable, constants.X_OK);
      if (!(await stat(executable)).isFile()) continue;
    } catch { continue; }
    // Pi requires a specific model/provider for auth check. There is no
    // account-wide assertion we can make before a model has been selected.
    if (harness === "pi") return "unknown";
    const args = harness === "codex" ? ["login", "status"] : ["auth", "status", "--json"];
    return new Promise(resolve => {
      const child = execFile(executable, args, {
        cwd: "/", timeout: 4000, killSignal: "SIGKILL", maxBuffer: 16_384, encoding: "utf8",
      }, (error, stdout, stderr) => {
        // Keep potentially identifying output private, including on failure.
        if (error && error.code !== 1) return resolve("unknown");
        if (harness === "codex") {
          if (!error) return resolve("signed-in");
          return resolve(/not logged in/i.test(stdout + stderr) ? "signed-out" : "unknown");
        }
        try {
          const { loggedIn } = JSON.parse(stdout);
          if (loggedIn === false) return resolve("signed-out");
          if (loggedIn === true && !error) return resolve("signed-in");
        } catch { /* Older releases may not support structured status. */ }
        resolve("unknown");
      });
      child.stdin?.end();
    });
  }
  return "missing";
}
