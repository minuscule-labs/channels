#!/usr/bin/env node
import { DatabaseSync, backup } from "node:sqlite";
import { chmod, cp, lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

// Online SQLite backups include committed WAL data without stopping the source app.
// These independent database snapshots are for UI review, not coordinated recovery.
export async function snapshotDevelopmentData({ source, destination }) {
  const sourceDirectory = await realpath(resolve(source));
  const requestedDestination = resolve(destination);
  await mkdir(dirname(requestedDestination), { recursive: true, mode: 0o700 });
  const destinationDirectory = join(await realpath(dirname(requestedDestination)), basename(requestedDestination));
  const withinSource = relative(sourceDirectory, destinationDirectory);
  if (!withinSource || (withinSource !== ".." && !withinSource.startsWith("../") && !isAbsolute(withinSource))) {
    throw new Error("Preview destination must be outside the source data directory");
  }
  const profile = await readFile(join(sourceDirectory, "local-profile.json"));
  // Refuse existing data. Refresh into a new destination rather than overwriting it.
  await mkdir(destinationDirectory, { mode: 0o700 });
  for (const name of ["channels.db", "relay.db"]) {
    const sourceDb = new DatabaseSync(join(sourceDirectory, name), { readOnly: true });
    try { await backup(sourceDb, join(destinationDirectory, name)); }
    finally { sourceDb.close(); }
    await chmod(join(destinationDirectory, name), 0o600);
  }
  await writeFile(join(destinationDirectory, "local-profile.json"), profile, { mode: 0o600 });
  const attachments = join(sourceDirectory, "attachments");
  try {
    await cp(attachments, join(destinationDirectory, "attachments"), {
      recursive: true, filter: async path => !(await lstat(path)).isSymbolicLink(),
    });
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  // No run locks, browser signing key, service configuration, Runtime files or backups.
  // Replace workspace roots so preview filesystem actions cannot target source folders.
  const relay = new DatabaseSync(join(destinationDirectory, "relay.db"));
  try {
    for (const { workspace_id: id } of relay.prepare("SELECT workspace_id FROM local_workspace_config").all()) {
      const root = join(destinationDirectory, "workspaces", Buffer.from(id).toString("hex"));
      await mkdir(root, { recursive: true, mode: 0o700 });
      relay.prepare("UPDATE local_workspace_config SET root_uri=?, notes_folder_id=NULL WHERE workspace_id=?")
        .run(pathToFileURL(root).href, id);
    }
    // A copied key must never become a valid credential in a second installation.
    relay.exec("DELETE FROM agent_credentials");
  } finally { relay.close(); }
  const marker = { kind: "channels-ui-preview", version: 1, createdAt: new Date().toISOString(), sourceDirectory };
  await writeFile(join(destinationDirectory, "preview.json"), JSON.stringify(marker, null, 2) + "\n", { mode: 0o600 });
  return { destination: destinationDirectory, createdAt: marker.createdAt, agentsEnabled: false };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { source: { type: "string" }, destination: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) console.log("Usage: pnpm dev:snapshot [--source <production-data>] [--destination <new-preview-data>]\nDefaults: ~/.minu/channels → ~/.minu/channels-preview. Production stays running; existing destinations are refused.");
  else {
    process.umask(0o077);
    try { console.log(JSON.stringify(await snapshotDevelopmentData({ source: values.source ?? join(homedir(), ".minu/channels"), destination: values.destination ?? join(homedir(), ".minu/channels-preview") }))); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
