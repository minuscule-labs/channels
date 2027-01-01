import { generateKeyPairSync, sign } from "node:crypto";
import type { DeviceExchange, EnrollmentChallenge } from "../src/host-enrollment-contracts.ts";
import { enrollmentPayload, exchangePayload } from "../src/host-proof.ts";

export function device() {
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey.export({ format: "jwk" }).x!;
  const signature = (bytes: Buffer) => sign(null, bytes, pair.privateKey).toString("base64url");
  return {
    publicKey,
    complete: (proof: EnrollmentChallenge) => ({ action: "complete", hostId: proof.hostId,
      challenge: proof.challenge, signature: signature(enrollmentPayload(proof)) }),
    exchange(input: Omit<DeviceExchange, "signature">) { return { ...input, signature: signature(exchangePayload(input)) }; },
  };
}
