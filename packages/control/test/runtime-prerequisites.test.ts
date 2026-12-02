import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { reviewedRuntimeRoot } from "./runtime-prerequisites.ts";

test("optional Runtime integration can be omitted locally", () => {
  assert.equal(reviewedRuntimeRoot({}), undefined);
});

test("required Runtime integration rejects absent or blank prerequisites instead of skipping", () => {
  for (const root of [undefined, "", "  "]) {
    assert.throws(() => reviewedRuntimeRoot({ MINU_RUNTIME_INTEGRATION_REQUIRED: "1", MINU_RUNTIME_ROOT: root }), /exact built Runtime/);
  }
});

test("Runtime integration keeps the exact absolute root and rejects relative fallback paths", () => {
  const root = resolve("reviewed-runtime");
  assert.equal(reviewedRuntimeRoot({ MINU_RUNTIME_INTEGRATION_REQUIRED: "1", MINU_RUNTIME_ROOT: root }), root);
  assert.throws(() => reviewedRuntimeRoot({ MINU_RUNTIME_ROOT: "../runtime" }), /absolute path/);
});
