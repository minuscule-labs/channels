import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { verifiedPR } from "./check-pr-ci.mjs";
import { checkReleaseCi, successfulMainCiRun } from "./check-release-ci.mjs";

const expected = { repository: "minuscule-labs/channels", sha: "a".repeat(40) };
const run = (overrides = {}) => ({ id: 10, head_sha: expected.sha, head_branch: "main", event: "push",
  path: ".github/workflows/ci.yml", repository: { full_name: expected.repository },
  head_repository: { full_name: expected.repository }, status: "completed", conclusion: "success", ...overrides });

test("accepts successful exact-commit main CI and rejects missing or malformed evidence", () => {
  assert.equal(successfulMainCiRun([run()], expected).id, 10);
  for (const value of [[], undefined, null, {}]) assert.throws(() => successfulMainCiRun(value, expected));
  assert.throws(() => successfulMainCiRun([run({ id: undefined })], expected), /identity/);
});

for (const [description, overrides] of Object.entries({
  "another commit": { head_sha: "b".repeat(40) },
  "another branch": { head_branch: "feature" },
  "a pull request": { event: "pull_request" },
  "a manual workflow": { event: "workflow_dispatch" },
  "another workflow": { path: ".github/workflows/release.yml" },
  "another repository": { repository: { full_name: "someone/channels" } },
  "a fork head": { head_repository: { full_name: "someone/channels" } },
})) {
  test(`rejects a green run belonging to ${description}`, () => {
    assert.throws(() => successfulMainCiRun([run(overrides)], expected), /No main push CI run/);
  });
}

for (const status of ["queued", "in_progress", "waiting"]) {
  test(`fails closed while CI is ${status}`, () => {
    assert.throws(() => successfulMainCiRun([run({ status, conclusion: null })], expected), /must complete successfully/);
  });
}
for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", "neutral", "skipped", null]) {
  test(`fails closed on completed CI with conclusion ${conclusion}`, () => {
    assert.throws(() => successfulMainCiRun([run({ conclusion })], expected), /must complete successfully/);
  });
}

test("does not fall back to an older success when newer matching CI fails or is pending", () => {
  for (const newer of [run({ id: 11, conclusion: "failure" }), run({ id: 11, status: "in_progress", conclusion: null })]) {
    assert.throws(() => successfulMainCiRun([run(), newer], expected), /must complete successfully/);
  }
  assert.equal(successfulMainCiRun([run({ conclusion: "failure" }), run({ id: 11 })], expected).id, 11);
});

test("queries the correct workflow, main push and exact SHA with bounded authenticated HTTP", async () => {
  const result = await checkReleaseCi({ ...expected, token: "test-token", apiUrl: "https://api.github.com", fetcher: async (url, options) => {
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(url.pathname, "/repos/minuscule-labs/channels/actions/workflows/ci.yml/runs");
    assert.equal(url.searchParams.get("head_sha"), expected.sha);
    assert.equal(url.searchParams.get("event"), "push");
    assert.equal(url.searchParams.get("branch"), "main");
    assert.equal(options.headers.authorization, "Bearer test-token");
    assert.ok(options.signal instanceof AbortSignal);
    return { ok: true, json: async () => ({ workflow_runs: [run()] }) };
  } });
  assert.deepEqual(result, { runId: 10, sha: expected.sha });
});

test("rejects missing configuration, HTTP errors, malformed JSON and network failures", async () => {
  for (const overrides of [{ token: "" }, { sha: "short" }, { repository: "not-a-repository" }]) {
    await assert.rejects(checkReleaseCi({ ...expected, token: "test", ...overrides, fetcher: () => assert.fail("must not fetch") }));
  }
  for (const status of [403, 404, 500]) {
    await assert.rejects(checkReleaseCi({ ...expected, token: "test", fetcher: async () => ({ ok: false, status }) }), new RegExp(`HTTP ${status}`));
  }
  await assert.rejects(checkReleaseCi({ ...expected, token: "test", fetcher: async () => ({ ok: true, json: async () => ({}) }) }), /Invalid CI/);
  await assert.rejects(checkReleaseCi({ ...expected, token: "test", fetcher: async () => { throw new Error("network unavailable"); } }), /network unavailable/);
});

test("release workflow gates before installation/build and keeps packaging, draft and token protections", () => {
  const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  const gate = workflow.indexOf("run: node scripts/check-release-ci.mjs");
  assert.ok(gate > 0 && gate < workflow.indexOf("run: pnpm install"));
  assert.match(workflow, /actions: read/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github.token \}\}/);
  assert.doesNotMatch(workflow, /run: pnpm (test|check)\b/);
  for (const command of ["run: pnpm release:pack", "run: pnpm release:smoke", "--verify-tag", "--draft"]) assert.ok(workflow.includes(command));
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.ok(ci.includes("node --test scripts/release*.test.mjs"));
  assert.match(ci, /run: pnpm test/);
  assert.match(ci, /run: pnpm web:test/);
});

const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const ciJob = (name) => {
  const block = ci.split(/\n(?=  [a-z][a-z-]*:\n)/).find((part) => part.startsWith(`  ${name}:\n`));
  assert.ok(block, `Missing CI job: ${name}`);
  return block;
};
const jobCondition = (name) => {
  const match = ciJob(name).match(/^    if: \$\{\{ (.+) \}\}$/m);
  assert.ok(match, `Missing condition for CI job: ${name}`);
  return match[1];
};
const evaluateCondition = (condition, eventName, draft, os = "ubuntu-latest", verified) => runInNewContext(condition, {
  github: { event_name: eventName, event: { pull_request: { draft } } },
  matrix: { os },
  needs: { reuse: { outputs: { verified } } },
  cancelled: () => false,
  always: () => true,
});

test("CI responds to PR readiness changes and cancels superseded PR runs", () => {
  const types = ci.match(/  pull_request:\n    types: \[([^\]]+)\]/)?.[1].split(/,\s*/);
  assert.deepEqual(types, ["opened", "synchronize", "reopened", "ready_for_review", "converted_to_draft"]);
  assert.match(ci, /cancel-in-progress: \$\{\{ github.event_name == 'pull_request' \}\}/);
});

test("drafts skip CI, main reuses only positive evidence and manual runs select macOS alone", () => {
  const allJobs = [...ci.slice(ci.indexOf("\njobs:\n")).matchAll(/^  ([a-z][a-z-]*):\n/gm)].map(match => match[1]);
  assert.deepEqual(allJobs, ["reuse", "verify", "browser-shards", "browser", "release-package"]);
  assert.match(ciJob("verify"), /- run: pnpm check\n/);
  assert.match(ciJob("verify"), /- run: pnpm test\n        env:/);
  assert.match(ci, /  workflow_dispatch:/);
  assert.match(ci, /format\('PR #\{0\} · \{1\} · \{2\}', github.event.pull_request.number, github.sha,/);
  assert.match(ciJob("reuse"), /run: node scripts\/check-pr-ci.mjs/);
  assert.match(ciJob("reuse"), /verified: \$\{\{ steps.check.outputs.verified \}\}/);
  const platform = ciJob("verify").match(/os: \["\$\{\{ (.+) \}\}"\]/)?.[1];
  assert.ok(platform);
  const linux = ["verify", "browser-shards", "release-package"];
  for (const name of linux) assert.match(ciJob(name), /needs: reuse/);
  for (const [event, draft, verified, expectedJobs] of [
    ["pull_request", true, undefined, []],
    ["pull_request", false, undefined, linux],
    ["push", undefined, "true", ["reuse"]],
    ["push", undefined, "false", ["reuse", ...linux]],
    ["push", undefined, undefined, ["reuse", ...linux]],
    ["workflow_dispatch", undefined, undefined, ["verify"]],
  ]) {
    const jobs = ["reuse", ...linux].filter(name => evaluateCondition(jobCondition(name), event, draft, undefined, verified));
    assert.deepEqual(jobs, expectedJobs, event);
    assert.equal(evaluateCondition(platform, event), event === "workflow_dispatch" ? "macos-latest" : "ubuntu-latest");
  }
});

test("verification prepares the pinned sibling Runtime before testing Channels", () => {
  const verify = ciJob("verify");
  assert.match(verify, /defaults:\n      run:\n        working-directory: channels/);
  assert.match(verify, /uses: actions\/checkout@v4\n        with:\n          path: channels/);
  assert.match(verify, /repository="\$\(node -p 'require\("\.\/runtime-source\.json"\)\.repository'\)"/);
  assert.match(verify, /commit="\$\(node -p 'require\("\.\/runtime-source\.json"\)\.commit'\)"/);
  assert.match(verify, /repository: \$\{\{ steps\.runtime_source\.outputs\.repository \}\}\n          ref: \$\{\{ steps\.runtime_source\.outputs\.commit \}\}\n          path: runtime/);
  assert.match(verify, /cache-dependency-path: \|\n            channels\/pnpm-lock\.yaml\n            runtime\/pnpm-lock\.yaml/);
  assert.match(verify, /run: pnpm install --frozen-lockfile\n        working-directory: runtime/);
  const build = verify.indexOf("- name: Build pinned Runtime\n        run: pnpm check\n        working-directory: runtime");
  assert.ok(build >= 0 && build < verify.indexOf("- run: pnpm test\n"));
  assert.doesNotMatch(verify, /continue-on-error:/);
});

test("web type and unit checks run on Linux only during full verification", () => {
  for (const command of ["web:check", "web:test"]) {
    const condition = ciJob("verify").match(new RegExp(`- run: pnpm ${command}\\n        if: \\$\\{\\{ (.+) \\}\\}`))?.[1];
    assert.ok(condition, `Missing platform condition for ${command}`);
    for (const eventName of ["pull_request", "push"]) {
      assert.equal(evaluateCondition(condition, eventName, false), true);
      assert.equal(evaluateCondition(condition, eventName, false, "macos-latest"), false);
    }
  }
});

test("browser aggregation remains fail-closed for full verification", () => {
  assert.match(jobCondition("browser"), /^always\(\) && needs\.browser-shards\.result != 'skipped'$/);
  assert.match(ciJob("browser"), /needs: browser-shards/);
  assert.match(ciJob("browser"), /SHARDS_RESULT: \$\{\{ needs\.browser-shards\.result \}\}/);
  assert.match(ciJob("browser"), /run: test "\$SHARDS_RESULT" = success/);
});

test("browser image matches locked Playwright and avoids OS/browser installation", () => {
  const lockfile = readFileSync(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");
  const version = lockfile.match(/'@playwright\/test':\n\s+specifier: [^\n]+\n\s+version: ([\d.]+)/)?.[1];
  assert.ok(version, "Missing locked Playwright version");
  assert.ok(ciJob("browser-shards").includes(`image: mcr.microsoft.com/playwright:v${version}-noble`));
  assert.match(ciJob("browser-shards"), /options: --ipc=host/);
  assert.doesNotMatch(ciJob("browser-shards"), /playwright install/);
  assert.match(ciJob("browser-shards"), /shard: \[1, 2, 3\]/);
  const config = readFileSync(new URL("../packages/web/playwright.config.ts", import.meta.url), "utf8");
  assert.match(config, /workers: 1/);
});


test("manual macOS runs retain sandboxed managed adapter coverage outside root shards", () => {
  const verify = ciJob("verify");
  assert.match(verify, /name: Provision sandboxed managed adapters\n        if: \$\{\{ matrix.os == 'macos-latest' \}\}/);
  assert.match(verify, /command -v tmux/);
  assert.match(verify, /pnpm --filter @minu\/channels-control exec playwright-core install chromium/);
  assert.match(verify, /name: Verify shared managed work surfaces\n        if: \$\{\{ matrix.os == 'macos-latest' \}\}/);
  assert.match(verify, /MINU_TEST_MANAGED_SURFACES: "1"/);
  assert.match(verify, /test "\$\(id -u\)" != 0/);
  assert.match(verify, /node --test packages\/control\/dist\/test\/terminal-persistence.integration.js packages\/control\/dist\/test\/browser-sessions.integration.js/);
  assert.match(verify, /test:browser managed-work-surfaces.spec.ts --workers=1 --retries=0/);
  assert.doesNotMatch(verify, /continue-on-error|no-sandbox|disable-web-security/);
  assert.doesNotMatch(ciJob("browser-shards"), /MINU_TEST_MANAGED_SURFACES/);
  const config = readFileSync(new URL("../packages/web/playwright.config.ts", import.meta.url), "utf8");
  assert.match(config, /managedFixture = process.env.MINU_TEST_MANAGED_SURFACES === "1"/);
  assert.match(config, /managedFixture \? \[\] : \["\*\*\/managed-work-surfaces.spec.ts"\]/);
});

test("main reuses a passing same-repository PR only for its tested merge tree", () => {
  const repository = expected.repository;
  const repo = { full_name: repository };
  const [commit, before, head, tree, tested] = "abcde".split("").map(c => c.repeat(40));
  const input = { repository, commit, before, tree, parents: [before, head] };
  const pull = { number: 204, merged_at: "2026-12-26T16:22:45Z", merge_commit_sha: commit,
    base: { ref: "main", repo }, head: { sha: head, repo } };
  const prRun = run({ head_sha: head, event: "pull_request", head_branch: "feature",
    display_title: `PR #204 · ${tested} · Feature` });
  const merge = { sha: tested, tree: { sha: tree }, parents: [{ sha: before }, { sha: head }] };
  const jobs = ["verify (ubuntu-latest)", "browser", "browser-shards (1)", "browser-shards (2)",
    "browser-shards (3)", "release-package"].map(name => ({ name, conclusion: "success" }));
  function check({ push = {}, prs = [pull], runs = [prRun], checkout = merge, results = jobs } = {}) {
    const responses = {
      [`commits/${commit}/pulls`]: prs,
      [`actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`]: { workflow_runs: runs },
      [`git/commits/${tested}`]: checkout,
      "actions/runs/10/jobs": { jobs: results },
    };
    return verifiedPR({ ...input, ...push }, path => responses[path]);
  }
  assert.equal(check(), 10);
  for (const [description, options] of Object.entries({
    direct: { push: { parents: [before] } },
    batch: { push: { before: head } },
    unassociated: { prs: [] },
    differentMerge: { prs: [{ ...pull, merge_commit_sha: tested }] },
    fork: { prs: [{ ...pull, head: { sha: head, repo: { full_name: "fork/channels" } } }] },
    missing: { runs: [] },
    wrongPR: { runs: [{ ...prRun, display_title: `PR #205 · ${tested} · Feature` }] },
    oldWorkflow: { runs: [{ ...prRun, display_title: "Feature" }] },
    stale: { runs: [{ ...prRun, head_sha: before }] },
    manual: { runs: [{ ...prRun, event: "workflow_dispatch" }] },
    cancelled: { runs: [{ ...prRun, conclusion: "cancelled" }, prRun] },
    pending: { runs: [{ ...prRun, status: "in_progress" }] },
    changed: { checkout: { ...merge, tree: { sha: head } } },
    otherBase: { checkout: { ...merge, parents: [{ sha: head }, { sha: head }] } },
    draft: { results: jobs.map(job => ({ ...job, conclusion: "skipped" })) },
    incomplete: { results: jobs.slice(0, -1) },
    failedShard: { results: jobs.map((job, i) => i === 2 ? { ...job, conclusion: "failure" } : job) },
  })) assert.equal(check(options), undefined, description);
});
