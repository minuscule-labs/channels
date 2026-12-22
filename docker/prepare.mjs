import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const hash = value => createHash("sha256").update(value).digest("hex");
const forbidden = name => [".git", "node_modules", "dist", ".aws", ".codex", ".claude", ".pi", ".npmrc", ".netrc", "credentials.json"].includes(name) || /^\.env(?:\.|$)/.test(name) || /\.(?:pem|key)$/.test(name) || /\.(?:db|sqlite|sqlite3)(?:-(?:wal|shm))?$/.test(name);
export function sourceInventory(directory, base = directory) {
  const result = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name), info = lstatSync(path), key = relative(base, path).split("\\").join("/");
    if (forbidden(name)) throw new Error("Generated Runtime context contains excluded state or dependencies");
    if (info.isDirectory()) result.push(...sourceInventory(path, base));
    else if (info.isFile()) result.push({ path: key, sha256: hash(readFileSync(path)) });
    else if (info.isSymbolicLink()) {
      const target = readlinkSync(path), resolved = realpathSync(path), outside = relative(realpathSync(base), resolved);
      if (isAbsolute(target) || outside === ".." || outside.startsWith("../") || isAbsolute(outside)) throw new Error("Runtime source symlink escapes its context");
      result.push({ path: key, symlink: target });
    } else throw new Error("Unsupported Runtime source entry");
  }
  return result;
}
function cleanArchive(directory) {
  for (const name of readdirSync(directory)) { const path = join(directory, name); if (forbidden(name)) rmSync(path, { recursive: true, force: true }); else if (lstatSync(path).isDirectory()) cleanArchive(path); }
}
export function verifyContext(projectRoot = root) {
  const source = JSON.parse(readFileSync(join(projectRoot, "runtime-source.json"), "utf8"));
  const context = join(projectRoot, ".docker-context"), receipt = JSON.parse(readFileSync(join(context, "runtime-receipt.json"), "utf8"));
  if (receipt.kind !== "minucrew-runtime-archive" || receipt.commit !== source.commit || !/^[a-f0-9]{40}$/.test(receipt.commit)) throw new Error("Prepare the exact current Runtime pin before building");
  if (JSON.stringify(sourceInventory(join(context, "runtime"))) !== JSON.stringify(receipt.files)) throw new Error("Prepared Runtime context changed; archive the pin again");
  return { commit: receipt.commit, files: receipt.files.length, archiveSha256: receipt.archiveSha256 };
}
export function prepareContext(runtimeRepository, projectRoot = root) {
  const source = JSON.parse(readFileSync(join(projectRoot, "runtime-source.json"), "utf8"));
  if (!/^[a-f0-9]{40}$/.test(source.commit)) throw new Error("Invalid Runtime source pin");
  let repository = runtimeRepository;
  if (!repository) {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: projectRoot, encoding: "utf8" }).trim();
    repository = resolve(projectRoot, common, "../..", "runtime");
  }
  repository = realpathSync(repository);
  if (execFileSync("git", ["-C", repository, "cat-file", "-t", source.commit], { encoding: "utf8" }).trim() !== "commit") throw new Error("Runtime pin is not a commit in the supplied repository");
  const context = join(projectRoot, ".docker-context"); mkdirSync(context, { recursive: true, mode: 0o700 });
  if (lstatSync(context).isSymbolicLink()) throw new Error("Generated context must be a real directory");
  const stage = mkdtempSync(join(context, "stage-"));
  try {
    const archive = join(stage, "runtime.tar");
    execFileSync("git", ["-C", repository, "archive", "--format=tar", `--output=${archive}`, source.commit]);
    const unpacked = join(stage, "runtime"); mkdirSync(unpacked);
    execFileSync("tar", ["-xf", archive, "-C", unpacked]); cleanArchive(unpacked);
    const receipt = { kind: "minucrew-runtime-archive", commit: source.commit, archiveSha256: hash(readFileSync(archive)), files: sourceInventory(unpacked) };
    const destination = join(context, "runtime");
    if (existsSync(destination)) {
      const previous = JSON.parse(readFileSync(join(context, "runtime-receipt.json"), "utf8"));
      if (previous.kind !== receipt.kind || lstatSync(destination).isSymbolicLink()) throw new Error("Refusing to replace unknown generated context");
      renameSync(destination, join(context, `previous-${randomUUID()}`));
    }
    renameSync(unpacked, destination);
    writeFileSync(join(context, "runtime-receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
    return verifyContext(projectRoot);
  } finally { rmSync(stage, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--verify") console.log(JSON.stringify(verifyContext()));
  else if (args.length === 0 || (args.length === 2 && args[0] === "--runtime-repo")) console.log(JSON.stringify(prepareContext(args[1])));
  else throw new Error("Use docker/prepare.mjs [--runtime-repo <Git repository>] or --verify");
}
