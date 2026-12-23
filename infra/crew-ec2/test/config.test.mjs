import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { validateConfig, renderBootstrap, checkUserDataSize, webPorts } from "../scripts/config.mjs";

const example = JSON.parse(readFileSync(new URL("../config.example.json", import.meta.url), "utf8"));
test("tunnel deployments require no inbound port and legacy public ports remain explicit", () => {
  assert.deepEqual(webPorts(validateConfig(example).webAccess), []);
  assert.deepEqual(webPorts("native"), [8443]);
  assert.deepEqual(webPorts("proxy"), [80, 443]);
  assert.deepEqual(webPorts(undefined), [80, 443]);
  for (const webAccess of [null, "public", 47415]) assert.throws(() => validateConfig({ ...example, webAccess }));
});
test("configuration rejects ambiguous targets and shell-bearing input", () => {
  assert.equal(validateConfig(example).dataVolumeGiB, 100);
  assert.equal(example.instanceType, "t3a.xlarge");
  for (const delta of [{ accountId: "123" }, { region: "us-east-1; echo secret" }, { availabilityZone: "us-west-2a" }, { amiId: "latest" }, { instanceType: "t4g.xlarge" }, { dataVolumeGiB: 2.5 }, { dataVolumeGiB: 0 }, { providerPassword: "never persist this" }]) assert.throws(() => validateConfig({ ...example, ...delta }));
});
test("the budget example changes only the instance and data disk, keeping private access and placeholders", () => {
  const budget = JSON.parse(readFileSync(new URL("../config.budget.example.json", import.meta.url), "utf8"));
  assert.deepEqual(validateConfig(budget), { ...example, instanceType: "t3a.small", dataVolumeGiB: 30 });
  for (const instanceType of ["t3a.micro", "t3aXsmall", "t4g.small", "m6a.small", "m7i.medium"]) {
    assert.throws(() => validateConfig({ ...budget, instanceType }), /instance size/);
  }
  assert.throws(() => validateConfig({ ...budget, dataVolumeGiB: 29 }), /Data volume/);
});
test("the actual EC2 payload fits its raw byte limit and parses as Bash", () => {
  const payload = renderBootstrap("vol-0123456789abcdef0");
  assert.ok(Buffer.byteLength(payload) <= 16 * 1024);
  const syntax = spawnSync("bash", ["-n"], { input: payload, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  assert.throws(() => renderBootstrap("vol-abc\nmkfs /dev/root"));
  assert.throws(() => checkUserDataSize("é".repeat(8193)), /16 KiB/);
  assert.equal(checkUserDataSize("x".repeat(16384)).length, 16384);
});
