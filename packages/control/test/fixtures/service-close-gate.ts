import fs from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Child-only preload: pause the real data lock's release so a second shutdown
// request arrives deterministically while cleanup is still in progress.
const root = process.env.MINU_TEST_SERVICE_ROOT!;
const remove = fs.rm;
fs.rm = async (...args: Parameters<typeof fs.rm>) => {
  if (args[0] === join(root, "data/run/instance.lock")
    && existsSync(join(root, "data/run/instance.lock/owner.json"))) {
    await fs.writeFile(join(root, "cleanup-entered"), "ready");
    while (!existsSync(join(root, "release-cleanup"))) await delay(10);
  }
  return remove(...args);
};
syncBuiltinESMExports();
process.on("SIGTERM", () => writeFileSync(join(root, "signal-observed"), "SIGTERM"));
