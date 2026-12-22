import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("SST pins the reviewed account/region and refuses example targets before resource creation", async () => {
  const directory = mkdtempSync(join(tmpdir(), "crew-sst-config-"));
  const originalConfig = process.env.CREW_CONFIG;
  const originalGlobal = globalThis.$config;
  try {
    globalThis.$config = config => config;
    const { default: config } = await import("../sst.config.ts");
    const example = JSON.parse(readFileSync(new URL("../config.example.json", import.meta.url), "utf8"));
    const path = join(directory, "config.json");
    process.env.CREW_CONFIG = path;
    writeFileSync(path, JSON.stringify({ ...example, accountId: "123456789012" }));
    const app = await config.app({ stage: "private-preview" });
    assert.equal(app.providers.aws.region, example.region);
    assert.deepEqual(app.providers.aws.allowedAccountIds, ["123456789012"]);
    assert.equal(app.protect, true); assert.equal(app.removal, "retain");
    await assert.rejects(config.app({ stage: "bad/stage" }));
    await assert.rejects(config.run(), /example AMI/);
    writeFileSync(path, JSON.stringify(example));
    await assert.rejects(config.run(), /example AWS account/);
  } finally {
    if (originalConfig === undefined) delete process.env.CREW_CONFIG; else process.env.CREW_CONFIG = originalConfig;
    if (originalGlobal === undefined) delete globalThis.$config; else globalThis.$config = originalGlobal;
    rmSync(directory, { recursive: true, force: true });
  }
});
