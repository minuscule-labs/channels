/** Separate from messages, Runtime observations and the evictable diagnostic journal. */
export const SESSION_MARKER_RETENTION = 1000;
export const SESSION_MARKER_INTENTS = ["start", "fresh", "replace", "resume", "restart", "reconnect", "pause", "stop"] as const;
export type SessionMarkerIntent = typeof SESSION_MARKER_INTENTS[number];
export type SessionMarkerEffect = "new_session" | "fresh" | "resumed" | "recovered" | "reconnected" | "paused" | "stopped";
export type SessionMarkerOutcome = "pending" | "confirmed" | "failed" | "unconfirmed";
export type SessionMarkerContext = "excluded" | "included" | "available";
export interface SessionMarker {
  id: string;
  conversationId: string;
  participantId: string;
  actorIdentityId: string;
  groupId?: string;
  afterSequence: number;
  requestedAt: string;
  updatedAt: string;
  intent: SessionMarkerIntent;
  outcome: SessionMarkerOutcome;
  effect?: SessionMarkerEffect;
  context?: SessionMarkerContext;
  generatedBriefIncluded?: boolean;
  contextThroughSequence?: number;
  newSessionActivated?: boolean;
}
export interface SessionMarkerActivation {
  id: string;
  epoch: string;
  effect: "new_session" | "fresh" | "recovered";
  context: SessionMarkerContext;
  generatedBriefIncluded: boolean;
}
export interface SessionMarkerRecord extends SessionMarker {
  workspaceId: string;
  epoch: string;
  activation?: Omit<SessionMarkerActivation, "id" | "epoch"> & { bindingId: string; generation: number; throughSequence: number };
}
export interface SessionMarkerCursor { afterSequence: number; requestedAt: string; id: string }
export interface SessionMarkerQuery { fromSequence: number; throughSequence: number; limit: number; before?: SessionMarkerCursor }
export interface SessionMarkerPage { records: SessionMarkerRecord[]; next?: SessionMarkerCursor }
export interface SessionMarkerFinish { outcome: Exclude<SessionMarkerOutcome, "pending">; effect?: SessionMarkerEffect; updatedAt: string }
export interface SessionMarkerStore {
  putSessionMarker(record: SessionMarkerRecord): Promise<void>;
  finishSessionMarker(id: string, epoch: string, finish: SessionMarkerFinish): Promise<void>;
  listSessionMarkers(conversationId: string, query: SessionMarkerQuery): Promise<SessionMarkerPage>;
  deleteSessionMarkers(conversationId: string): Promise<void>;
}
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const sequence = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const date = (value: unknown) => typeof value === "string" && value.length === 24 && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
export function validateSessionMarker(record: SessionMarkerRecord): void {
  if (![record.id, record.workspaceId, record.conversationId, record.participantId, record.actorIdentityId, record.epoch].every(validId)
    || (record.groupId !== undefined && !validId(record.groupId)) || !sequence(record.afterSequence)
    || !date(record.requestedAt) || !date(record.updatedAt) || !SESSION_MARKER_INTENTS.includes(record.intent)
    || !["pending", "confirmed", "failed", "unconfirmed"].includes(record.outcome)
    || (record.effect !== undefined && !["new_session", "fresh", "resumed", "recovered", "reconnected", "paused", "stopped"].includes(record.effect))
    || (record.activation !== undefined && (!validId(record.activation.bindingId) || !sequence(record.activation.generation)
      || !sequence(record.activation.throughSequence) || !["new_session", "fresh", "recovered"].includes(record.activation.effect)
      || !["excluded", "included", "available"].includes(record.activation.context)
      || typeof record.activation.generatedBriefIncluded !== "boolean"))) throw new Error("Invalid session marker");
}
export function validateSessionMarkerQuery(query: SessionMarkerQuery): void {
  if (!sequence(query.fromSequence) || !sequence(query.throughSequence) || query.fromSequence > query.throughSequence
    || !Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 100
    || (query.before !== undefined && (!query.before || typeof query.before !== "object" || Array.isArray(query.before)
      || Object.keys(query.before).some(key => !["afterSequence", "requestedAt", "id"].includes(key))
      || !sequence(query.before.afterSequence) || !date(query.before.requestedAt) || !validId(query.before.id)))) {
    throw new Error("Invalid session marker window");
  }
}
export function sameSessionMarkerIntent(left: SessionMarkerRecord, right: SessionMarkerRecord): boolean {
  return ["id", "workspaceId", "conversationId", "participantId", "actorIdentityId", "groupId", "afterSequence", "requestedAt", "intent", "epoch"]
    .every(key => left[key as keyof SessionMarkerRecord] === right[key as keyof SessionMarkerRecord]);
}
export function sessionMarkerOrder(left: SessionMarkerCursor, right: SessionMarkerCursor): number {
  return right.afterSequence - left.afterSequence || right.requestedAt.localeCompare(left.requestedAt) || right.id.localeCompare(left.id);
}
export function activateSessionMarker(record: SessionMarkerRecord, activation: SessionMarkerActivation,
  binding: { id: string; generation: number; workspaceId: string; conversationId: string; agentIdentityId: string }, throughSequence: number): SessionMarkerRecord {
  if (record.id !== activation.id || record.epoch !== activation.epoch || record.outcome !== "pending"
    || record.workspaceId !== binding.workspaceId || record.conversationId !== binding.conversationId || record.participantId !== binding.agentIdentityId
    || !sequence(throughSequence)) throw new Error("Session marker activation scope changed");
  const next = { ...record, activation: { bindingId: binding.id, generation: binding.generation, throughSequence,
    effect: activation.effect, context: activation.context, generatedBriefIncluded: activation.generatedBriefIncluded } };
  validateSessionMarker(next);
  if (record.activation && JSON.stringify(record.activation) !== JSON.stringify(next.activation)) throw new Error("Session marker activation changed");
  return next;
}
export function finishSessionMarker(record: SessionMarkerRecord, epoch: string, finish: SessionMarkerFinish): SessionMarkerRecord {
  if (record.epoch !== epoch || record.outcome !== "pending") return record;
  let outcome = finish.outcome;
  const effect = finish.effect ?? record.activation?.effect;
  const requiresActivation = effect === "new_session" || effect === "fresh" || effect === "recovered";
  const allowed: Record<SessionMarkerIntent, readonly SessionMarkerEffect[]> = { start: ["new_session"], fresh: ["fresh"], replace: ["new_session"],
    resume: ["resumed"], restart: ["resumed", "recovered"], reconnect: ["resumed", "reconnected"], pause: ["paused"], stop: ["stopped"] };
  if (outcome === "confirmed" && (!effect || !allowed[record.intent].includes(effect) || (requiresActivation && record.activation?.effect !== effect))) outcome = "unconfirmed";
  const next = { ...record, outcome, effect: outcome === "confirmed" ? effect : undefined, updatedAt: finish.updatedAt };
  validateSessionMarker(next);
  return next;
}
/** Strict member-safe projection. No spread from a private record into a response. */
export function publicSessionMarker(record: SessionMarkerRecord, epoch: string): SessionMarker {
  validateSessionMarker(record);
  return { id: record.id, conversationId: record.conversationId, participantId: record.participantId,
    actorIdentityId: record.actorIdentityId, groupId: record.groupId, afterSequence: record.afterSequence,
    requestedAt: record.requestedAt, updatedAt: record.updatedAt, intent: record.intent,
    outcome: record.outcome === "pending" && record.epoch !== epoch ? "unconfirmed" : record.outcome,
    effect: record.effect, context: record.activation?.context,
    generatedBriefIncluded: record.activation?.generatedBriefIncluded,
    contextThroughSequence: record.activation?.throughSequence, newSessionActivated: record.activation ? true : undefined };
}
export class MemorySessionMarkers implements SessionMarkerStore {
  private records = new Map<string, SessionMarkerRecord>();
  async putSessionMarker(record: SessionMarkerRecord) {
    validateSessionMarker(record);
    const previous = this.records.get(record.id);
    if (previous && !sameSessionMarkerIntent(previous, record)) throw new Error("Session marker identity conflict");
    if (!previous) this.records.set(record.id, structuredClone(record));
    const retained = [...this.records.values()].filter(row => row.conversationId === record.conversationId).sort(sessionMarkerOrder);
    for (const expired of retained.slice(SESSION_MARKER_RETENTION)) this.records.delete(expired.id);
  }
  activate(activation: SessionMarkerActivation, binding: Parameters<typeof activateSessionMarker>[2], throughSequence: number) {
    const previous = this.records.get(activation.id);
    if (!previous) return; // A retained-history limit must not block session activation.
    this.records.set(previous.id, activateSessionMarker(previous, activation, binding, throughSequence));
  }
  async finishSessionMarker(id: string, epoch: string, finish: SessionMarkerFinish) {
    const previous = this.records.get(id);
    if (previous) this.records.set(id, finishSessionMarker(previous, epoch, finish));
  }
  async listSessionMarkers(conversationId: string, query: SessionMarkerQuery): Promise<SessionMarkerPage> {
    validateSessionMarkerQuery(query);
    const found = [...this.records.values()].filter(row => row.conversationId === conversationId && row.afterSequence >= query.fromSequence
      && row.afterSequence <= query.throughSequence && (!query.before || sessionMarkerOrder(row, query.before) > 0)).sort(sessionMarkerOrder);
    const records = found.slice(0, query.limit).map(row => structuredClone(row));
    const last = records.at(-1);
    return { records, next: found.length > query.limit && last ? { afterSequence: last.afterSequence, requestedAt: last.requestedAt, id: last.id } : undefined };
  }
  async deleteSessionMarkers(conversationId: string) {
    for (const [id, record] of this.records) if (record.conversationId === conversationId) this.records.delete(id);
  }
}
