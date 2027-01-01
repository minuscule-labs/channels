import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const text = z.string().min(1).refine(value => !!value.trim() && Buffer.byteLength(value) <= 64 * 1024);
const lease = { conversationId: id, deliveryId: id, lease: id };
export const connectorCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("poll") }),
  z.strictObject({ type: z.literal("receipt"), ...lease }),
  z.strictObject({ type: z.literal("admit"), ...lease }),
  z.strictObject({ type: z.literal("renew"), ...lease }),
  z.strictObject({ type: z.literal("uncertain"), ...lease }),
  z.strictObject({ type: z.literal("result"), ...lease, body: text }),
]);
export const connectorReply = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready"), generation: z.number().int().positive() }),
  z.strictObject({ type: z.literal("idle") }),
  z.strictObject({ type: z.literal("offer"), ...lease }),
  z.strictObject({ type: z.literal("reconcile"), ...lease }),
  z.strictObject({ type: z.literal("received") }),
  z.strictObject({ type: z.literal("admitted"), body: text }),
  z.strictObject({ type: z.literal("renewed") }),
  z.strictObject({ type: z.literal("uncertain") }),
  z.strictObject({ type: z.literal("committed") }),
]);
export type ConnectorCommand = z.infer<typeof connectorCommand>;
export type ConnectorReply = z.infer<typeof connectorReply>;
export const connectorPath = "/api/device/v1/connect";
export const frameLimit = 400 * 1024; // Escaped JSON for a 64 KiB message.
