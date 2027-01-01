import type { AgentRuntimePort } from "./relay.ts";

/** A trusted execution endpoint. Adapter lookup receives no participant, session or owner data.
 * Unassigned bindings belong to the original in-process host only. */
export interface ExecutionHostPort<Operations = AgentRuntimePort> {
  readonly executionEnvironmentId?: string;
  runtime(adapter: string): Operations | undefined;
}

export interface ExecutionTarget {
  readonly executionEnvironmentId?: string;
  runtimeAdapter: string;
}

export function sameExecutionTarget(a: ExecutionTarget, b: ExecutionTarget): boolean {
  return a.executionEnvironmentId === b.executionEnvironmentId && a.runtimeAdapter === b.runtimeAdapter;
}

export function runtimeForBinding<T>(host: ExecutionHostPort<T>, target: ExecutionTarget): T | undefined {
  const environment = target.executionEnvironmentId;
  if (environment !== host.executionEnvironmentId
    || (environment !== undefined && (typeof environment !== "string" || !environment.trim()))) return undefined;
  return host.runtime(target.runtimeAdapter);
}

/** Legacy callers supply their installed adapters directly. Only own entries are adapters. */
export function localExecutionHost<T>(runtimes: Readonly<Record<string, T>>): ExecutionHostPort<T> {
  return {
    runtime: adapter => Object.hasOwn(runtimes, adapter) ? runtimes[adapter] : undefined,
  };
}
