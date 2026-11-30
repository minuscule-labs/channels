// Renders the static placement mockup to PNGs. Usage (repo root): node docs/plans/search/mockups/capture.mjs
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../../../../packages/web/package.json"));
const { chromium } = require("@playwright/test");
const browser = await chromium.launch();
const page = pathToFileURL(resolve(here, "placement.html")).href;
for (const [view, file, width, height] of [
  ["results", "placement-desktop-results.png", 1440, 900],
  ["conversation", "placement-desktop-conversation.png", 1440, 900],
  ["narrow", "placement-narrow.png", 390, 844],
]) {
  const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await tab.goto(`${page}?view=${view}`);
  await tab.screenshot({ path: resolve(here, file) });
  await tab.close();
}
await browser.close();
