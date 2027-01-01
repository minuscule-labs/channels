import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import { hashPassword } from "better-auth/crypto";
import { backupLocalLibSqlDatabase, defaultConversationMigrationsFolder, localLibSqlUrl } from "@minu/channels-storage-drizzle";
import { defaultRelayMigrationsFolder } from "@minu/channels-relay-storage-drizzle";
import { approvedOrigin, exists, hostedProfile, owned, privateBytes, withExistingHostedState, type HostedProfile } from "./hosted-state.ts";
import { acquireConversationsDataDirectoryLock } from "./local-paths.ts";

type Ledger = Array<{ hash: string; created_at: number }>;
interface FileDigest { path: string; size: number; sha256: string }
interface Schema { ledger: Ledger; signature: string }
interface Manifest {
  kind: "minucrew-backup"; version: 1; createdAt: string; serviceId: string; workspaceId: string;
  product: { version: string; channelsCommit?: string; runtimeCommit: string }; schemas: { public: Schema; private: Schema }; files: FileDigest[];
}
export interface HostedRecoveryOptions { conversationsMigrationsFolder?: string; relayMigrationsFolder?: string }
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const objectName = /^attachment_[0-9a-f]{32}$/;
const payloadMarker = "backup-payload.json";
const fixedFiles = ["channels.db", "relay.db", "hosted-profile.json", "hosted-auth.key"];
const safeFile = (path: string) => (fixedFiles.includes(path) || path === payloadMarker) || /^attachments\/attachment_[0-9a-f]{32}$/.test(path);
const rows = (db: DatabaseSync, sql: string, ...args: Array<string | number>) => db.prepare(sql).all(...args) as Array<Record<string, any>>;
const one = (db: DatabaseSync, sql: string, ...args: Array<string | number>) => rows(db, sql, ...args)[0];
async function sqlite(path: string, readOnly = true) {
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(path, { readOnly, enableForeignKeyConstraints: true });
}
async function sync(path: string) { const file = await open(path, "r"); try { await file.sync(); } finally { await file.close(); } }
async function save(path: string, value: string | Uint8Array) {
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(value); await file.sync(); } finally { await file.close(); }
}
async function digest(path: string): Promise<Omit<FileDigest, "path">> {
  await owned(path);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW), sha = createHash("sha256");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) throw new Error("Redirected recovery file");
    let size = 0;
    for await (const chunk of file.createReadStream({ autoClose: false })) { size += chunk.length; sha.update(chunk); }
    if (size !== info.size) throw new Error("Recovery file changed while reading");
    return { size, sha256: sha.digest("hex") };
  } finally { await file.close(); }
}
async function copy(source: string, destination: string) {
  await owned(source);
  const input = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  let output: Awaited<ReturnType<typeof open>> | undefined;
  try {
    output = await open(destination, "wx", 0o600);
    const info = await input.stat();
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) throw new Error("Redirected recovery file");
    for await (const chunk of input.createReadStream({ autoClose: false })) {
      let offset = 0;
      while (offset < chunk.length) { const { bytesWritten } = await output.write(chunk.subarray(offset)); if (!bytesWritten) throw new Error("Recovery copy made no progress"); offset += bytesWritten; }
    }
    await output.sync();
  } finally { try { await input.close(); } finally { await output?.close(); } }
}
function schemaSignature(db: DatabaseSync) {
  const objects = rows(db, "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> '__drizzle_migrations' ORDER BY type,name");
  return hash(JSON.stringify(objects.map(value => ({ ...value, sql: value.sql?.replace(/[`"\[\]]/g, "").replace(/\s+/g, " ").trim(),
    ...(value.type === "table" ? { columns: rows(db, `PRAGMA table_xinfo(${JSON.stringify(value.name)})`) } : {}) }))));
}
async function supportedSchema(folder: string): Promise<Schema> {
  const journal = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8"));
  const db = await sqlite(":memory:", false), ledger: Ledger = [];
  try {
    for (const entry of journal.entries) {
      if (!/^[A-Za-z0-9_]+$/.test(entry.tag) || !Number.isSafeInteger(entry.when)) throw new Error("Invalid migration inventory");
      const source = await readFile(join(folder, entry.tag + ".sql"), "utf8");
      db.exec(source); ledger.push({ hash: hash(source), created_at: entry.when });
    }
    return { ledger, signature: schemaSignature(db) };
  } finally { db.close(); }
}
async function schemas(options: HostedRecoveryOptions) {
  return { public: await supportedSchema(options.conversationsMigrationsFolder ?? defaultConversationMigrationsFolder()), private: await supportedSchema(options.relayMigrationsFolder ?? defaultRelayMigrationsFolder()) };
}
function checkDatabase(db: DatabaseSync, expected: Schema) {
  if (one(db, "PRAGMA integrity_check")?.integrity_check !== "ok" || rows(db, "PRAGMA foreign_key_check").length) throw new Error("Database integrity check failed");
  const ledger = rows(db, "SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at").map(row => ({ hash: row.hash, created_at: Number(row.created_at) }));
  if (JSON.stringify(ledger) !== JSON.stringify(expected.ledger) || schemaSignature(db) !== expected.signature) throw new Error("Unsupported database schema");
}
async function productVersion() {
  for (let path = dirname(fileURLToPath(import.meta.url)), i = 0; i < 7; i++, path = dirname(path)) {
    try {
      const pkg = JSON.parse(await readFile(join(path, "package.json"), "utf8"));
      if (!["@minu/channels-workspace", "@minu/channels"].includes(pkg.name)) continue;
      const runtimeCommit = pkg.minuRelease?.runtimeCommit ?? JSON.parse(await readFile(join(path, "runtime-source.json"), "utf8")).commit;
      if (typeof pkg.version !== "string" || !/^[a-f0-9]{40}$/.test(runtimeCommit)) throw new Error("Invalid product source metadata");
      return { version: pkg.version, runtimeCommit, ...(pkg.minuRelease?.channelsCommit ? { channelsCommit: pkg.minuRelease.channelsCommit } : {}) };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  throw new Error("Product source metadata unavailable");
}
async function validateData(directory: string, expected: Awaited<ReturnType<typeof schemas>>) {
  const profile = await hostedProfile(directory), key = await privateBytes(join(directory, "hosted-auth.key"));
  if (key.length !== 32) throw new Error("Invalid hosted key");
  const pub = await sqlite(join(directory, "channels.db")); let priv: DatabaseSync | undefined;
  try {
    priv = await sqlite(join(directory, "relay.db"));
    checkDatabase(pub, expected.public); checkDatabase(priv, expected.private);
    const authority = one(priv, "SELECT service_id FROM service_identity WHERE singleton='authority'"), bootstrap = one(priv, "SELECT * FROM team_auth_bootstrap WHERE id='owner'");
    if (authority?.service_id !== profile.serviceId || !bootstrap?.complete || bootstrap.workspace_id !== profile.workspaceId || !one(pub, "SELECT id FROM workspaces WHERE id=?", profile.workspaceId)) throw new Error("Hosted service/profile mapping mismatch");
    for (const account of rows(priv, "SELECT a.*,u.id AS user_id,p.identity_id AS provisioned FROM account_principals a LEFT JOIN team_auth_users u ON a.subject=u.id LEFT JOIN team_auth_provisioning p ON p.user_id=u.id")) {
      if (account.provider_id !== "team-password-v1" || !account.user_id || account.provisioned !== account.identity_id || one(pub, "SELECT type FROM identities WHERE id=?", account.identity_id)?.type !== "human") throw new Error("Restored account mapping mismatch");
    }
    for (const slot of profile.slots) {
      const config = one(priv, "SELECT * FROM workspace_agent_configs WHERE id=?", slot.configId);
      if (!config || config.agent_identity_id !== slot.identityId || config.workspace_id !== profile.workspaceId || config.runtime_adapter !== slot.adapter || one(pub, "SELECT type FROM identities WHERE id=?", slot.identityId)?.type !== "agent") throw new Error("Hosted slot mapping mismatch");
    }
    const objects = new Map(rows(pub, "SELECT id,status,size,content_hash FROM conversation_attachments").map(row => [row.id, row]));
    if (await exists(join(directory, "attachments"))) {
      await owned(join(directory, "attachments"), true);
      for (const name of await readdir(join(directory, "attachments"))) {
        if (!objectName.test(name)) throw new Error("Unexpected attachment object");
        const bytes = await digest(join(directory, "attachments", name)), record = objects.get(name);
        if (record && (bytes.size !== record.size || bytes.sha256 !== record.content_hash)) throw new Error("Attachment bytes do not match database");
      }
    }
    for (const [id, record] of objects) {
      if (!objectName.test(id) || (record.status !== "deleting" && !await exists(join(directory, "attachments", id)))) throw new Error("Referenced attachment is missing");
    }
    return profile;
  } finally { try { pub.close(); } finally { priv?.close(); } }
}
async function reserve(destination: string, marker: string) {
  const directory = await destinationPath(destination), parent = dirname(directory);
  await mkdir(directory, { mode: 0o700 }); // exclusive, including an existing empty directory
  await save(join(directory, marker), JSON.stringify({ version: 1, startedAt: new Date().toISOString() }));
  await sync(directory); await sync(parent);
  return directory;
}
async function destinationPath(path: string) { return join(await realpath(dirname(resolve(path))), basename(resolve(path))); }
async function separate(source: string, destination: string) {
  const a = await realpath(source), b = await destinationPath(destination);
  if (a === b || a.startsWith(b + sep) || b.startsWith(a + sep)) throw new Error("Recovery source and destination must not overlap");
}
async function complete(directory: string, marker: string, name: string, value: unknown) {
  const temporary = join(directory, `.complete-${randomUUID()}`);
  await save(temporary, JSON.stringify(value, null, 2) + "\n");
  await link(temporary, join(directory, name)); // atomic, refuses replacement
  await rm(temporary); await sync(directory);
  await rm(join(directory, marker)); await sync(directory); await sync(dirname(directory));
}
async function payloadFiles(directory: string) {
  const result = [...fixedFiles];
  if (await exists(join(directory, payloadMarker))) result.push(payloadMarker);
  if (await exists(join(directory, "attachments"))) for (const name of await readdir(join(directory, "attachments"))) if (objectName.test(name)) result.push("attachments/" + name);
  return result.sort();
}
/** Offline coordinated cutoff: the lifetime lock excludes normal Crew writers throughout capture. */
export async function backupHostedData(dataDirectory: string, destination: string, options: HostedRecoveryOptions & { whileLocked?: (result: { directory: string; serviceId: string; files: number; manifestDigest: string; workspaceRootDigest: string; restored: boolean }) => Promise<void> } = {}) {
  return withExistingHostedState(dataDirectory, async ({ directory, profile }) => {
    await separate(directory, destination);
    const expected = await schemas(options);
    // Never traverse temporary upload files; published orphan objects are retained and hashed.
    const target = await reserve(destination, "backup-incomplete.json"), data = join(target, "data");
    await mkdir(data, { mode: 0o700 }); await mkdir(join(data, "attachments"), { mode: 0o700 });
    await save(join(data, payloadMarker), JSON.stringify({ kind: "minucrew-backup-payload", version: 1, serviceId: profile.serviceId }));
    await sync(data); await sync(target);
    for (const name of ["channels.db", "relay.db"]) { await backupLocalLibSqlDatabase(localLibSqlUrl(join(directory, name)), join(data, name)); await sync(join(data, name)); }
    for (const name of ["hosted-profile.json", "hosted-auth.key"]) await copy(join(directory, name), join(data, name));
    if (await exists(join(directory, "attachments"))) {
      await owned(join(directory, "attachments"), true);
      for (const name of await readdir(join(directory, "attachments"))) {
        if (objectName.test(name)) await copy(join(directory, "attachments", name), join(data, "attachments", name));
        else if (!/^\.attachment_[0-9a-f]{32}\.[0-9a-f-]+\.tmp$/.test(name)) throw new Error("Unexpected attachment path");
      }
    }
    await validateData(data, expected);
    const files = await Promise.all((await payloadFiles(data)).map(async path => ({ path, ...await digest(join(data, path)) })));
    await sync(join(data, "attachments")); await sync(data);
    const manifest: Manifest = { kind: "minucrew-backup", version: 1, createdAt: new Date().toISOString(), serviceId: profile.serviceId, workspaceId: profile.workspaceId, product: await productVersion(), schemas: expected, files };
    await complete(target, "backup-incomplete.json", "manifest.json", manifest);
    const result = { directory: target, serviceId: profile.serviceId, files: files.length, manifestDigest:hash(JSON.stringify(manifest,null,2)+"\n"),workspaceRootDigest:hash(profile.workspaceRoot),restored:await exists(join(directory,"restore-complete.json")) };
    await options.whileLocked?.(result);
    return result;
  });
}
async function bundle(directory: string, options: HostedRecoveryOptions) {
  await owned(directory, true);
  if (await exists(join(directory, "backup-incomplete.json"))) throw new Error("Backup is incomplete");
  const manifestBytes=await privateBytes(join(directory,"manifest.json")),manifest = JSON.parse(manifestBytes.toString("utf8")) as Manifest;
  const expected = await schemas(options);
  if (manifest.kind !== "minucrew-backup" || manifest.version !== 1 || JSON.stringify(manifest.schemas) !== JSON.stringify(expected) || !Array.isArray(manifest.files)) throw new Error("Unsupported backup manifest");
  if ((await readdir(directory)).sort().join() !== "data,manifest.json") throw new Error("Unexpected backup files");
  await owned(join(directory, "data"), true);
  if ((await readdir(join(directory, "data"))).some(name => ![...fixedFiles, payloadMarker, "attachments"].includes(name))) throw new Error("Unexpected backup payload");
  const seen = new Set<string>();
  for (const file of manifest.files) {
    if (!file || !safeFile(file.path) || seen.has(file.path) || !Number.isSafeInteger(file.size) || file.size < 1 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("Invalid backup file inventory");
    seen.add(file.path);
    const actual = await digest(join(directory, "data", file.path));
    if (actual.size !== file.size || actual.sha256 !== file.sha256) throw new Error("Backup digest mismatch");
  }
  if ([...fixedFiles, payloadMarker].some(name => !seen.has(name)) || (await payloadFiles(join(directory, "data"))).some(name => !seen.has(name))) throw new Error("Backup inventory is incomplete");
  const payload = JSON.parse((await privateBytes(join(directory, "data", payloadMarker))).toString("utf8"));
  if (payload.kind !== "minucrew-backup-payload" || payload.version !== 1 || payload.serviceId !== manifest.serviceId) throw new Error("Backup payload marker mismatch");
  const profile = await validateData(join(directory, "data"), expected);
  if (profile.serviceId !== manifest.serviceId || profile.workspaceId !== manifest.workspaceId) throw new Error("Backup source identity mismatch");
  return { manifest, manifestDigest:hash(manifestBytes), expected, profile };
}
/** Read-only, same-code schema/digest/identity validation; never opens live state. */
export async function verifyHostedBackup(backupDirectory: string, options: HostedRecoveryOptions & { expectedServiceId?: string } = {}) {
  const { manifest,manifestDigest } = await bundle(resolve(backupDirectory), options);
  if (options.expectedServiceId && manifest.serviceId !== options.expectedServiceId) throw new Error("Backup belongs to another service");
  return { complete: true, serviceId: manifest.serviceId, files: manifest.files.length,manifestDigest };
}
async function sanitize(directory: string, profile: HostedProfile, workspaceRoot: string) {
  const pub = await sqlite(join(directory, "channels.db"), false); let priv: DatabaseSync | undefined;
  const now = new Date().toISOString();
  try {
    priv = await sqlite(join(directory, "relay.db"), false);
    const cutoffs = rows(pub, "SELECT p.conversation_id,p.id,coalesce(max(m.sequence),0) AS sequence FROM participants p LEFT JOIN messages m ON m.conversation_id=p.conversation_id WHERE p.type <> 'human' GROUP BY p.conversation_id,p.id");
    const credentials = rows(priv, "SELECT user_id FROM team_auth_accounts WHERE provider_id='credential'");
    const passwords = await Promise.all(credentials.map(async row => ({ id: row.user_id, password: await hashPassword(randomBytes(48).toString("base64url")) })));
    pub.exec("BEGIN IMMEDIATE"); priv.exec("BEGIN IMMEDIATE");
    for (const value of passwords) priv.prepare("UPDATE team_auth_accounts SET password=?,updated_at=? WHERE user_id=? AND provider_id='credential'").run(value.password, Date.now(), value.id);
    // A restored service must pair devices again, including pending proofs and offline hosts.
    priv.exec("DELETE FROM execution_host_routes; DELETE FROM execution_host_assignments; DELETE FROM execution_hosts;");
    priv.exec("DELETE FROM team_auth_sessions; DELETE FROM team_auth_verifications; DELETE FROM conversation_agent_bindings; DELETE FROM shared_execution_sessions; DELETE FROM pending_message_batches; DELETE FROM local_runtime_owners;");
    priv.prepare("UPDATE team_auth_invitations SET revoked_at=?").run(now);
    for (const record of rows(priv, "SELECT id,conversation_id FROM conversation_agent_session_history WHERE state='active'")) {
      const cutoff = one(pub, "SELECT coalesce(max(sequence),0) AS sequence FROM messages WHERE conversation_id=?", record.conversation_id).sequence;
      priv.prepare("UPDATE conversation_agent_session_history SET conversation_sequence_at_retirement=? WHERE id=?").run(cutoff, record.id);
    }
    priv.prepare("UPDATE conversation_agent_session_history SET state='retired',retired_at=coalesce(retired_at,?),retirement_reason=CASE WHEN state='active' THEN 'recovered' ELSE retirement_reason END,cleanup_action='none',cleanup_status='not_required',last_observed_runtime_status='unknown',last_verified_at=NULL,updated_at=?").run(now, now);
    for (const row of rows(priv, "SELECT * FROM agent_credentials")) {
      const value = JSON.parse(row.definition); value.revokedAt = now; value.updatedAt = now; value.revision = row.revision + 1; value.secretGeneration = (value.secretGeneration ?? 0) + 1; value.secretHash = hash(randomBytes(32));
      priv.prepare("UPDATE agent_credentials SET revision=?,definition=? WHERE id=?").run(value.revision, JSON.stringify(value), row.id);
    }
    for (const config of rows(priv, "SELECT * FROM workspace_agent_configs")) {
      const previous = one(priv, "SELECT revision FROM shared_execution_grants WHERE workspace_id=? AND config_id=?", config.workspace_id, config.id), revision = (previous?.revision ?? 0) + 1;
      const value = { workspaceId: config.workspace_id, configId: config.id, revision, fingerprint: hash("restore:" + randomUUID()), state: "revoked", actorIdentityId: "operator_restore", nativeAccess: "full-os-user", updatedAt: now };
      priv.prepare("INSERT INTO shared_execution_grants(workspace_id,config_id,revision,definition) VALUES(?,?,?,?) ON CONFLICT(workspace_id,config_id) DO UPDATE SET revision=excluded.revision,definition=excluded.definition").run(config.workspace_id, config.id, revision, JSON.stringify(value));
    }
    for (const task of rows(pub, "SELECT id,focused_task_json FROM conversations WHERE focused_task_json IS NOT NULL")) {
      const value = JSON.parse(task.focused_task_json);
      if (["pending", "starting", "running"].includes(value.state)) { value.state = "blocked"; pub.prepare("UPDATE conversations SET focused_task_json=? WHERE id=?").run(JSON.stringify(value), task.id); }
    }
    pub.exec("UPDATE messages SET delivery_state='canceled',delivery_revision=delivery_revision+1 WHERE delivery_state='pending'");
    for (const intent of rows(pub, "SELECT * FROM steering_intents")) {
      const value = JSON.parse(intent.record_json); value.targetToken = "invalidated_by_restore";
      if (["pending", "dispatching"].includes(value.phase)) value.phase = "uncertain";
      pub.prepare("UPDATE steering_intents SET record_json=? WHERE conversation_id=? AND actor_id=? AND request_id=?").run(JSON.stringify(value), intent.conversation_id, intent.actor_id, intent.request_id);
    }
    for (const cutoff of cutoffs) {
      pub.prepare("INSERT INTO agent_cursors(conversation_id,participant_id,last_processed_sequence,updated_at) VALUES(?,?,?,?) ON CONFLICT(conversation_id,participant_id) DO UPDATE SET last_processed_sequence=max(last_processed_sequence,excluded.last_processed_sequence),updated_at=excluded.updated_at").run(cutoff.conversation_id, cutoff.id, cutoff.sequence, now);
      priv.prepare("INSERT INTO agent_host_cursors(conversation_id,participant_id,last_processed_sequence,updated_at) VALUES(?,?,?,?) ON CONFLICT(conversation_id,participant_id) DO UPDATE SET last_processed_sequence=max(last_processed_sequence,excluded.last_processed_sequence),updated_at=excluded.updated_at").run(cutoff.conversation_id, cutoff.id, cutoff.sequence, now);
    }
    priv.prepare("UPDATE local_workspace_config SET root_uri=?,updated_at=? WHERE workspace_id=?").run(workspaceRoot, now, profile.workspaceId);
    pub.exec("COMMIT"); priv.exec("COMMIT");
  } catch (error) { try { pub.exec("ROLLBACK"); } catch {} try { priv?.exec("ROLLBACK"); } catch {} throw error; }
  finally { try { pub.close(); } finally { priv?.close(); } }
}
export async function restoreHostedData(backupDirectory: string, destination: string, workspaceRoot: string, options: HostedRecoveryOptions & { origin?: string; expectedServiceId?: string } = {}) {
  const source = resolve(backupDirectory), { manifest, expected, profile } = await bundle(source, options);
  await separate(source, destination);
  if (options.expectedServiceId && options.expectedServiceId !== manifest.serviceId) throw new Error("Backup belongs to another service");
  const root = await realpath(workspaceRoot);
  if (!(await lstat(root)).isDirectory()) throw new Error("Explicit replacement source directory required");
  const target = await reserve(destination, "restore-incomplete.json");
  await mkdir(join(target, "attachments"), { mode: 0o700 }); await mkdir(join(target, "run"), { mode: 0o700 });
  const lock = await acquireConversationsDataDirectoryLock(target);
  try {
    for (const file of manifest.files.filter(file => file.path !== payloadMarker)) await copy(join(source, "data", file.path), join(target, file.path));
    for (const file of manifest.files.filter(file => file.path !== payloadMarker)) {
      const actual = await digest(join(target, file.path));
      if (actual.size !== file.size || actual.sha256 !== file.sha256) throw new Error("Backup changed during restore copy");
    }
    await validateData(target, expected);
    await sanitize(target, profile, root);
    profile.workspaceRoot = root; if (options.origin) profile.origin = approvedOrigin(options.origin);
    await writeFile(join(target, "hosted-profile.json"), JSON.stringify(profile, null, 2) + "\n", { mode: 0o600 });
    await writeFile(join(target, "hosted-auth.key"), randomBytes(32), { mode: 0o600 });
    await validateData(target, expected);
    for (const path of await payloadFiles(target)) await sync(join(target, path));
    await sync(join(target, "attachments")); await sync(join(target, "run")); await sync(target);
    await complete(target, "restore-incomplete.json", "restore-complete.json", { kind: "minucrew-restored", version: 1, serviceId: profile.serviceId, workspaceRoot: root, restoredAt: new Date().toISOString(), backupCreatedAt: manifest.createdAt });
    return { directory: target, serviceId: profile.serviceId, accountRecoveryRequired: true, agentsDisabled: true };
  } finally { await lock.release(); }
}
