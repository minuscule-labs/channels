import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const sha = /^[0-9a-f]{40}$/;
const required = ["verify (ubuntu-latest)", "release-package", "browser",
  "browser-shards (1)", "browser-shards (2)", "browser-shards (3)"];

// A successful workflow alone can be a draft with every job skipped.
export function verifiedPR({ repository, commit, before, tree, parents }, api) {
  if (parents.length !== 2 || parents[0] !== before || ![commit, tree, ...parents].every(id => sha.test(id))) return;
  const head = parents[1];
  const pr = api(`commits/${commit}/pulls`).find(p =>
    p.merged_at && p.merge_commit_sha === commit && p.base.ref === "main" &&
    p.base.repo.full_name === repository && p.head.repo?.full_name === repository && p.head.sha === head);
  if (!pr) return;

  const [run] = api(`actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`).workflow_runs;
  if (!run || !Number.isSafeInteger(run.id) || run.id <= 0 || run.path !== ".github/workflows/ci.yml" ||
      run.event !== "pull_request" || run.head_sha !== head || run.repository.full_name !== repository ||
      run.head_repository?.full_name !== repository || run.status !== "completed" || run.conclusion !== "success") return;

  // Actions reports the branch tip as head_sha. The run title records the actual PR checkout.
  const match = /^PR #(\d+) · ([0-9a-f]{40}) · /.exec(run.display_title);
  if (!match || Number(match[1]) !== pr.number) return;
  const tested = api(`git/commits/${match[2]}`);
  if (tested.sha !== match[2] || tested.tree.sha !== tree || tested.parents.length !== 2 ||
      !parents.every((id, i) => tested.parents[i].sha === id)) return;

  const { jobs } = api(`actions/runs/${run.id}/jobs`);
  if (!required.every(name => jobs.some(job => job.name === name && job.conclusion === "success"))) return;
  return run.id;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA, BEFORE, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  let run;
  try {
    const [commit, tree, ...parents] = execFileSync("git", ["show", "-s", "--format=%H %T %P", "HEAD"],
      { encoding: "utf8" }).trim().split(" ");
    if (commit === GITHUB_SHA) {
      run = verifiedPR({ repository, commit, before: BEFORE, tree, parents }, path =>
        JSON.parse(execFileSync("gh", ["api", `repos/${repository}/${path}`], { encoding: "utf8", timeout: 15000 })));
    }
  } catch {
    console.warn("Could not verify PR evidence. Running the full Linux suite.");
  }
  const summary = run
    ? `Reused [PR CI](https://github.com/${repository}/actions/runs/${run}) for the identical tree at ${GITHUB_SHA}.`
    : "Running the full Linux suite. No matching verified PR was found.";
  console.log(summary);
  appendFileSync(GITHUB_STEP_SUMMARY, summary + "\n");
  appendFileSync(GITHUB_OUTPUT, `verified=${Boolean(run)}\n`);
}
