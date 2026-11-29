import { describe, expect, it } from "vitest";
import { ConversationClientError } from "@minu/channels-core/client";
import { canEditAfterReportFailure, readReportIntent, reportStorageKey, validReportBody } from "../src/lib/thread-reports";

describe("manual thread report recovery", () => {
  const input = { actorIdentityId: "human", requestId: "request_1234567890", body: "A focused result", sourceMessageId: "child-message" };
  it("preserves the exact actor-scoped payload and key for uncertain retries", () => {
    expect(readReportIntent(JSON.stringify({ input }), "human")).toEqual({ input });
    expect(readReportIntent(JSON.stringify({ input }), "other")).toBeUndefined();
    expect(reportStorageKey("w", "child", "human")).not.toBe(reportStorageKey("w", "child", "other"));
    expect(readReportIntent("invalid", "human")).toBeUndefined();
    expect(readReportIntent(JSON.stringify({ input: { ...input, requestId: "short" } }), "human")).toBeUndefined();
  });
  it("bounds UTF-8 summary bytes while retaining exact whitespace", () => {
    expect(validReportBody(" ")).toBe(false); expect(validReportBody("é".repeat(8000))).toBe(true);
    expect(validReportBody("é".repeat(8001))).toBe(false);
    expect(readReportIntent(JSON.stringify({ input: { ...input, body: "  Result\n" } }), "human")?.input.body).toBe("  Result\n");
  });
  it("never discards a previous unknown outcome after a later denial", () => {
    for (const status of [400, 401, 403, 404]) {
      const error = new ConversationClientError("rejected", status);
      expect(canEditAfterReportFailure(error, false)).toBe(true);
      expect(canEditAfterReportFailure(error, true)).toBe(false);
    }
    for (const error of [new ConversationClientError("conflict", 409), new ConversationClientError("unavailable", 500), new Error("network")])
      expect(canEditAfterReportFailure(error, false)).toBe(false);
  });
});
