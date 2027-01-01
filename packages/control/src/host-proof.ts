import { createHash, createPublicKey, verify } from "node:crypto";
import type { DeviceExchange, EnrollmentChallenge } from "./host-enrollment-contracts.ts";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// Fixed-order payloads with separate purposes. The device signs locally, with its own key.
export function enrollmentPayload(input: EnrollmentChallenge) {
  return Buffer.from(JSON.stringify(["minucrew/enroll/v1", input.serviceId, input.hostId, input.publicKey,
    input.challenge, input.expiresAt]));
}
export function exchangePayload(input: Omit<DeviceExchange, "signature">) {
  return Buffer.from(JSON.stringify(["minucrew/exchange/v1", input.serviceId, input.hostId, input.assignmentId,
    input.workspaceId, input.configId, input.agentIdentityId, input.runtimeAdapter, input.policyDigest,
    input.generation, input.issuedAt, input.credential === undefined ? null : digest(input.credential),
    ...(input.nextCredential === undefined ? [] : [digest(input.nextCredential)])]));
}
export function verifyDeviceProof(publicKey: string, payload: Buffer, signature: string) {
  try {
    const key = createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "Ed25519", x: publicKey } });
    const bytes = Buffer.from(signature, "base64url");
    return key.export({ format: "jwk" }).x === publicKey && bytes.toString("base64url") === signature
      && verify(null, payload, key, bytes);
  } catch { return false; }
}
