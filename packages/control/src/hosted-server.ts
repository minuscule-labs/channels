import { HostDelivery } from "./host-delivery.ts";
import { attachHostSockets } from "./host-socket.ts";
import { HostEnrollment } from "./host-enrollment.ts";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isBrowserNavigation} from "@minu/channels-core/browser-urls";
import { HostedAgentActions } from "./hosted-agent-actions.ts";
import { HostedSharedExecution } from "./hosted-shared-execution.ts";
import type { CreateServerAgentInput, ServerHarnessStatus } from "./shared-execution-contracts.ts";
import { createServer, type RequestListener } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import type { ConversationService } from "@minu/channels-core";
import { HostedAuthorization } from "./hosted-authorization.ts";
import { HostedEventStream } from "./hosted-events.ts";
import { createHostedRoutes } from "./hosted-routes.ts";
import { requestTarget, securityHeaders, sendError } from "./hosted-http.ts";
import { createTeamAccessHandler, type TeamAccessServerOptions } from "./team-access-server.ts";

export type HostedBindAddress = "127.0.0.1" | "::1" | "0.0.0.0";
export function hostedBindAddress(value: unknown = "127.0.0.1"): HostedBindAddress {
  if (value !== "127.0.0.1" && value !== "::1" && value !== "0.0.0.0") throw new RangeError("Hosted host must be 127.0.0.1, ::1 or explicit 0.0.0.0");
  return value;
}
export interface HostedServerOptions extends Omit<TeamAccessServerOptions, "host"> {
  host?: HostedBindAddress;
  tls?: { cert: Buffer; key: Buffer };
  service: ConversationService;
  sharedExecution?: HostedSharedExecution;
  agentSetup?: {
    available(workspaceId: string): boolean;
    harnesses(): Promise<ServerHarnessStatus[]>;
    create(workspaceId: string, input: CreateServerAgentInput, admit: () => Promise<void>): Promise<void>;
  };
  agentActions?: HostedAgentActions;
  hostEnrollment?: HostEnrollment;
  hostDelivery?: HostDelivery;
  heartbeatIntervalMs?: number;
  maxQueuedEvents?: number;
  maxQueuedBytes?: number;
}
/** Explicit authenticated application ingress; no internal/local proxy. Defaults to loopback. */
export async function createHostedServer({ tls, ...options }: HostedServerOptions) {
  const bind = hostedBindAddress(options.host);
  if (options.auth.options.publicStorage !== options.service.storage || options.membership.auth !== options.auth
    || options.auth.origin !== options.origin) throw new Error("Hosted composition mismatch");
  if (options.sharedExecution) {
    if (!(options.sharedExecution instanceof HostedSharedExecution)) throw new Error("Hosted execution composition mismatch");
    options.sharedExecution.assertComposition(options.auth,options.service.storage);
  }
  if(options.agentActions && (!(options.agentActions instanceof HostedAgentActions) || options.agentActions.auth!==options.auth || options.agentActions.service!==options.service))throw new Error("Hosted lifecycle composition mismatch");
  options.agentActions?.assertComposition(options.auth,options.service);
  if (options.hostEnrollment && (!(options.hostEnrollment instanceof HostEnrollment) || options.hostEnrollment.auth !== options.auth)) {
    throw new Error("Hosted enrollment composition mismatch");
  }
  if (options.hostDelivery && (!(options.hostDelivery instanceof HostDelivery)
    || options.hostDelivery.enrollment !== options.hostEnrollment || options.hostDelivery.service !== options.service)) {
    throw new Error("Hosted delivery composition mismatch");
  }
  for (const value of [options.heartbeatIntervalMs, options.maxQueuedEvents, options.maxQueuedBytes]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) throw new RangeError("Invalid stream bounds");
  }
  if ((options.heartbeatIntervalMs ?? 15_000) > 60_000 || (options.maxQueuedEvents ?? 128) > 4096 || (options.maxQueuedBytes ?? 1024 * 1024) > 16 * 1024 * 1024) throw new RangeError("Invalid stream bounds");
  const policy = new HostedAuthorization({ resolver: options.auth.resolver, resources: options.service.storage });
  const streams = new Set<HostedEventStream>();
  let closing = false, shutdown: Promise<void> | undefined;
  const team = createTeamAccessHandler(options), routes = createHostedRoutes({ ...options, policy, streams });
  const handle: RequestListener = async (request, response) => {
    securityHeaders(response);
    const deadline = setTimeout(() => response.destroy(), 15_000); deadline.unref();
    const clearDeadline = () => clearTimeout(deadline);
    response.once("finish", clearDeadline); response.once("close", clearDeadline);
    try {
      if (closing) { response.writeHead(503); response.end(); return; }
      const url = requestTarget(request, options.origin);
      if (url.pathname.startsWith("/api/crew/")) await routes(request, response, url, clearDeadline);
      else if((url.pathname==="/" || isBrowserNavigation(url.pathname,request.method,request.headers.accept,String(request.headers["sec-fetch-dest"]??""))) && (request.method==="GET"||request.method==="HEAD")){
        let data:Buffer;try{data=await readFile(join(options.webDirectory,"hosted.html"));}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT"){response.writeHead(404);response.end();return;}throw error;}
        response.writeHead(200,{"content-type":"text/html; charset=utf-8"});response.end(request.method==="HEAD"?undefined:data);
      }else await team(request,response);
    } catch (error) { sendError(response, error); }
  };
  if (tls && new URL(options.origin).protocol !== "https:") throw new Error("Native TLS requires an HTTPS origin");
  const server = tls ? createHttpsServer(tls, handle) : createServer(handle);
  const closeSockets = options.hostDelivery && attachHostSockets(server, options.origin, options.hostDelivery);
  server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject); server.listen(options.port ?? 0, bind, () => { server.off("error", reject); resolve(); });
  });
  const address = server.address() as AddressInfo;
  return {
    endpoint: `${tls ? "https" : "http"}://${address.family === "IPv6" ? "[::1]" : "127.0.0.1"}:${address.port}`,
    close(): Promise<void> {
      if (shutdown) return shutdown;
      closing = true; for (const stream of streams) stream.close();
      shutdown = Promise.all([closeSockets?.(),
        new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))]).then(() => {});
      server.closeAllConnections(); return shutdown;
    },
  };
}
