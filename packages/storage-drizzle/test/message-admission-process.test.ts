import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { DrizzleLibSqlConversationStorage } from "../src/storage.ts";

test("SQLite admission vs edit is fenced across independent processes, not only the local write queue", { timeout: 10_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "admission-process-"));
  const url = `file:${join(directory, "data.db")}`;
  const storage = await DrizzleLibSqlConversationStorage.open({ url });
  const database = createClient({ url });
  try {
    await database.batch([
      "INSERT INTO identities(id,type,created_at,updated_at) VALUES('author','human','now','now')",
      "INSERT INTO workspaces(id,slug,name,created_at,updated_at) VALUES('workspace','workspace','Workspace','now','now')",
      "INSERT INTO workspace_members(workspace_id,identity_id,mention_handle,access_role,joined_at,updated_at) VALUES('workspace','author','author','owner','now','now')",
      "INSERT INTO conversations(id,workspace_id,created_at) VALUES('conversation','workspace','now')",
      "INSERT INTO participants(conversation_id,id,type,position) VALUES('conversation','author','human',0)",
    ], "write");
    await database.execute("INSERT INTO messages(id,conversation_id,sequence,participant_id,targets_json,body,created_at,delivery_state) VALUES('message','conversation',1,'author','[]','original','now','pending')");
    const source = `import {once} from 'node:events';
      const {DrizzleLibSqlConversationStorage}=await import(${JSON.stringify(new URL("../src/storage.js", import.meta.url).href)});
      const storage=await DrizzleLibSqlConversationStorage.open({url:process.argv[1]});
      const go=once(process,'message'); process.send({ready:true}); await go;
      try {
        const ref={conversationId:'conversation',messageId:'message',revision:1};
        const changed=process.argv[2]==='admit' ? await storage.admitMessages([ref])
          : await storage.mutatePendingMessage(ref,'author',{type:'edit',body:'changed'});
        process.send({changed});
      } catch(error) {process.send({code:error.code??'unexpected'});}
      finally {await storage.close(); process.disconnect();}`;
    const children = ["admit", "edit"].map(operation => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", source, url, operation], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
      t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); });
      return child;
    });
    const ready = await Promise.all(children.map(child => once(child, "message")));
    assert.ok(ready.every(([message]) => (message as { ready: boolean }).ready));
    const results = children.map(child => once(child, "message"));
    const exits = children.map(child => once(child, "exit"));
    for (const child of children) child.send("go");
    const values = (await Promise.all(results)).map(([value]) => value as { changed?: boolean; code?: string });
    await Promise.all(exits);
    assert.equal(values.filter(value => value.changed === true).length, 1);
    // Definite contention may reject instead of waiting; it must never report success.
    assert.ok(values.every(value => typeof value.changed === "boolean" || value.code === "SQLITE_BUSY"));
    const row = (await database.execute("SELECT body,delivery_revision,delivery_state FROM messages WHERE id='message'")).rows[0]!;
    assert.deepEqual([row.body, row.delivery_revision, row.delivery_state], values[0]!.changed
      ? ["original", 1, "sealed"] : ["changed", 2, "pending"]);
  } finally { database.close(); await storage.close(); await rm(directory, { recursive: true, force: true }); }
});
