import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import type { BrowserType } from "playwright-core";
const require = createRequire(import.meta.url);
/** Optional production adapter; never require Chromium during CLI/control startup. */
export function browserAdapter(): { chromium?: BrowserType; state: "available" | "unavailable"; message?: string } {
  try {
    const chromium = (require("playwright-core") as typeof import("playwright-core")).chromium;
    if (!existsSync(chromium.executablePath())) throw new Error();
    return { chromium, state: "available" };
  } catch { return { state: "unavailable", message: "Managed Chromium unavailable. Provision the pinned Playwright Chromium binary for this execution host; other features remain usable." }; }
}
