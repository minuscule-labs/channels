import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createLocalProductApp } from "../../src/local.ts";

// Exercise the actual app/daemon/browser/terminal shutdown chain in a separate
// process. No executable Runtime adapter, model, provider or personal profile.
const root = process.argv[2]!;
const app = await createLocalProductApp({
  dataDirectory: join(root, "data"), workspaceRoot: root,
  conversationsPort: 0, controlPort: 0, webUrl: "http://127.0.0.1:5199/",
  runtimeAdapter: "offline", runtime: { async status() { return "offline"; } },
});

let closing: Promise<void> | undefined;
function shutdown(signal: string) {
  // Match the CLI's contract: only the owning host exits, after app.close().
  closing ??= (async () => {
    await app.close();
    await writeFile(join(root, "app-closed"), signal);
  })();
  void closing.then(() => process.exit(0), error => {
    console.error(error);
    process.exit(1);
  });
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("disconnect", () => shutdown("disconnect"));
process.send!({ endpoint: app.controlEndpoint, launchUrl: app.issueBrowserLaunchUrl(), conversationId: app.conversationId });
