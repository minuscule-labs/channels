import { createPrivateKey, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdir, open, realpath, rename, stat } from "node:fs/promises";
import { join, dirname, resolve, sep } from "node:path";
import { z } from "zod";
import { approvedOrigin, owned, privateBytes } from "./hosted-state.ts";
import { acquireConversationsDataDirectoryLock } from "./local-paths.ts";
import { digest, enrollmentPayload, exchangePayload } from "./host-proof.ts";
import { deviceExchange, type ExecutionScope } from "./host-enrollment-contracts.ts";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const key = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const setup = z.strictObject({
  origin: z.string(), cwd: z.string(), adapter: z.enum(["pi", "codex", "claude-code"]),
  publicKey: key, privateKey: z.string(), salt: key, owner: id,
  serviceId: id.optional(), hostId: id.optional(),
});
const challenge = z.strictObject({ serviceId: id, hostId: id, publicKey: key, challenge: key, expiresAt: z.number().int() });
const assignment = deviceExchange.pick({ hostId: true, assignmentId: true, workspaceId: true,
  configId: true, agentIdentityId: true, runtimeAdapter: true, policyDigest: true }).extend({ state: z.literal("approved") });
const rotation = z.strictObject({ attempted: z.boolean().optional(), generation: z.number().int().nonnegative(), credential: key.optional(), next: key });
const nonce = () => randomBytes(32).toString("base64url");
export const deviceAdapter = setup.shape.adapter;

async function save(path: string, value: unknown) {
  const tmp = path + "." + randomUUID();
  const file = await open(tmp, "wx", 0o600);
  try { await file.writeFile(JSON.stringify(value)); await file.sync(); } finally { await file.close(); }
  await rename(tmp, path);
  const folder = await open(dirname(path), "r");
  try { await folder.sync(); } finally { await folder.close(); }
}
async function read(path: string): Promise<unknown> {
  try { return JSON.parse((await privateBytes(path)).toString("utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
function policy(local: z.infer<typeof setup>) {
  return digest(JSON.stringify(["crew-device-policy-v1", local.origin, local.adapter, local.cwd, "full-os-user", local.salt]));
}

export async function initDevice(directory: string, origin: string, folder: string, adapter: string, label: string) {
  const cwd = await realpath(folder);
  if (!(await stat(cwd)).isDirectory() || !label.trim() || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)) throw new Error("Invalid device settings");
  const pair = generateKeyPairSync("ed25519");
  const local = setup.parse({ origin: approvedOrigin(origin), cwd, adapter, salt: nonce(), owner: randomUUID(),
    publicKey: pair.publicKey.export({ format: "jwk" }).x, privateKey: pair.privateKey.export({ format: "pem", type: "pkcs8" }) });
  await mkdir(directory, { mode: 0o700 }); // Exclusive. Never replace a device identity.
  const location = await realpath(directory);
  if (location === cwd || location.startsWith(cwd + sep) || cwd === sep) throw new Error("Keep the device state outside the project");
  await mkdir(join(location, "run"), { mode: 0o700 });
  await save(join(location, "device.json"), local);
  return { action: "begin", label: label.trim(), publicKey: local.publicKey };
}

export async function openDevice(directory: string) {
  directory = resolve(directory);
  await owned(directory, true);
  await owned(join(directory, "run"), true);
  const local = setup.parse(await read(join(directory, "device.json")));
  approvedOrigin(local.origin);
  const privateKey = createPrivateKey(local.privateKey);
  const signature = (payload: Buffer) => sign(null, payload, privateKey).toString("base64url");
  const policyDigest = policy(local);
  const assertRoot = async () => {
    if (await realpath(local.cwd) !== local.cwd || !(await stat(local.cwd)).isDirectory()) throw new Error("Approved source changed");
  };
  await assertRoot();
  return {
    origin: local.origin, adapter: local.adapter, cwd: local.cwd, assertRoot,
    lock: () => acquireConversationsDataDirectoryLock(directory),
    policy() {
      if (!local.hostId || !local.serviceId) throw new Error("Pair this device first");
      return { hostId: local.hostId, policyDigest, adapter: local.adapter };
    },
    async prove(value: unknown) {
      const proof = challenge.parse(value);
      if (local.publicKey !== proof.publicKey || proof.expiresAt <= Date.now()) throw new Error("Challenge unavailable");
      const lock = await acquireConversationsDataDirectoryLock(directory);
      try {
        await save(join(directory, "device.json"), { ...local, serviceId: proof.serviceId, hostId: proof.hostId });
        return { complete: { action: "complete", hostId: proof.hostId, challenge: proof.challenge,
          signature: signature(enrollmentPayload(proof)) }, policyDigest, adapter: local.adapter };
      } finally { await lock.release(); }
    },
    bind(value: unknown) {
      const { state: _state, ...selected } = assignment.parse(value);
      if (!local.serviceId || local.hostId !== selected.hostId || selected.policyDigest !== policyDigest
        || selected.runtimeAdapter !== local.adapter) throw new Error("Device approval does not match");
      const scope: ExecutionScope = { ...selected, serviceId: local.serviceId };
      const base = join(directory, "assignment-" + digest(JSON.stringify(scope)));
      const path = base + ".json";
      return {
        scope,
        // Persist a candidate before sending. If the socket died after rotation,
        // try that saved successor only after the old generation was declined.
        async prepare(successor = false) {
          const stored = await read(path);
          const previous = stored ? rotation.parse(stored) : { generation: 0, credential: undefined, next: nonce() };
          const candidate = successor ? { generation: previous.generation + 1, credential: previous.next, next: nonce() } : previous;
          const proof = { ...scope, generation: candidate.generation, credential: candidate.credential,
            issuedAt: Date.now(), nextCredential: candidate.next };
          return { proof: { ...proof, signature: signature(exchangePayload(proof)) }, candidate, stored: !!stored && !!("attempted" in previous && previous.attempted) };
        },
        save: (value: z.infer<typeof rotation>) => save(path, rotation.parse(value)),
        async session(conversationId: string) {
          const file = base + "-" + digest(conversationId) + ".json";
          const record = z.strictObject({ sessionId: z.string().min(1), ownerId: z.string().min(1) });
          const data = await read(file);
          const ownerId = digest(JSON.stringify([local.owner, scope, conversationId]));
          const known = data === undefined ? undefined : record.parse(data);
          if (known && known.ownerId !== ownerId) throw new Error("Device session changed");
          return { ownerId, known, save: (sessionId: string) => save(file, { sessionId, ownerId }) };
        },
      };
    },
  };
}
export type CrewDevice = Awaited<ReturnType<typeof openDevice>>;
