import { isBrowserNavigation } from "@minu/channels-core/browser-urls";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, request as proxyRequest, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { extname, resolve, sep } from "node:path";
import { DEFAULT_WEB_PORT, isLocalConversationsHostname } from "./local-host.ts";

const CREW_FRAME_POLICY = "frame-ancestors 'none'";

function denyEmbedding(response: ServerResponse): void {
  response.setHeader("content-security-policy", CREW_FRAME_POLICY);
  response.setHeader("x-frame-options", "DENY");
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export interface LocalWebServerOptions {
  conversationsEndpoint: string;
  controlEndpoint: string;
  webDirectory: string;
  host?: "127.0.0.1" | "::1";
  port?: number;
  conversationsServiceToken: string;
  authenticateBrowser(cookieHeader: string | undefined): { identityId: string; renewalCookie?: string } | undefined;
  isQuiescing?(): boolean;
}

export interface LocalWebServer {
  endpoint: string;
  close(): Promise<void>;
}

function targetFor(pathname: string, options: LocalWebServerOptions): string | undefined {
  if (["/conversations", "/workspaces", "/identities"].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )) return options.conversationsEndpoint;
  if (pathname === "/local" || pathname.startsWith("/local/")) return options.controlEndpoint;
  return undefined;
}

function proxy(
  request: IncomingMessage,
  response: ServerResponse,
  target: string,
  headers: Record<string, string> = {},
  forwardCookie = false,
): void {
  const incoming = new URL(request.url ?? "/", "http://minu.local");
  const destination = new URL(target);
  destination.pathname = incoming.pathname;
  destination.search = incoming.search;
  const { origin: _origin, ...forwardedHeaders } = request.headers;
  if (!forwardCookie) delete forwardedHeaders.cookie;
  let upstreamResponse: IncomingMessage | undefined;
  let terminated = false;
  const stopUpstream = () => {
    request.unpipe(upstream);
    upstreamResponse?.unpipe(response);
    // Only a consumed response may have returned its socket to the HTTP pool.
    // complete can already be true while backpressure leaves unread body bytes.
    if (!upstreamResponse?.readableEnded) upstreamResponse?.destroy();
    if (!upstreamResponse?.readableEnded || !upstream.writableFinished) upstream.destroy();
  };
  const cancel = () => {
    if (terminated) return;
    terminated = true;
    stopUpstream();
  };
  const fail = () => {
    if (terminated) return;
    cancel();
    if (response.destroyed || response.writableEnded) return;
    if (response.headersSent) response.destroy();
    else {
      response.writeHead(502, { "content-type": "application/json; charset=utf-8" });
      response.end(`${JSON.stringify({ error: "Local product service unavailable" })}\n`);
    }
  };
  const upstream = proxyRequest(destination, {
    method: request.method,
    headers: {
      ...forwardedHeaders,
      host: destination.host,
      ...headers,
    },
  }, (incomingResponse) => {
    upstreamResponse = incomingResponse;
    // Keep error handling installed through destruction, including late cancellation.
    incomingResponse.on("error", fail);
    incomingResponse.once("aborted", fail);
    incomingResponse.once("close", () => { if (!incomingResponse.complete) fail(); });
    if (terminated || response.destroyed) {
      incomingResponse.destroy();
      return;
    }
    // Preserve a renewed browser credential instead of letting an upstream response clear it.
    const responseHeaders = { ...incomingResponse.headers };
    // Multiple CSP policies are enforced together. Keep upstream directives,
    // while preventing a proxied document from weakening Crew's own boundary.
    const upstreamCsp = responseHeaders["content-security-policy"];
    responseHeaders["content-security-policy"] = upstreamCsp
      ? [...(Array.isArray(upstreamCsp) ? upstreamCsp : [upstreamCsp]), CREW_FRAME_POLICY] : CREW_FRAME_POLICY;
    responseHeaders["x-frame-options"] = "DENY";
    if (response.hasHeader("set-cookie")) responseHeaders["set-cookie"] = [String(response.getHeader("set-cookie"))];
    response.writeHead(incomingResponse.statusCode ?? 502, responseHeaders);
    incomingResponse.pipe(response);
  });
  upstream.on("error", fail);
  request.once("aborted", cancel);
  request.once("error", cancel);
  // IncomingMessage.close also fires on normal request completion; response.close
  // owns cancellation while awaiting headers or streaming the response instead.
  response.once("close", cancel);
  response.once("error", () => { cancel(); response.destroy(); });
  if (request.aborted || response.destroyed) cancel();
  else request.pipe(upstream);
}

function safeStaticPath(webDirectory: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  const relative = decoded.replace(/^\/+/, "");
  const candidate = resolve(webDirectory, relative || "index.html");
  const root = resolve(webDirectory);
  return candidate === root || candidate.startsWith(`${root}${sep}`) ? candidate : undefined;
}

async function regularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function serveStatic(
  request: IncomingMessage,
  response: ServerResponse,
  webDirectory: string,
  pathname: string,
): Promise<void> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { allow: "GET, HEAD" });
    response.end();
    return;
  }
  const requested = safeStaticPath(webDirectory, pathname);
  if (!requested) {
    response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    response.end("Invalid path\n");
    return;
  }
  const path = await regularFile(requested) ? requested : resolve(webDirectory, "index.html");
  if (!(await regularFile(path))) {
    response.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    response.end("MinuCrew web assets are not built.\n");
    return;
  }
  const file = await stat(path);
  response.writeHead(200, {
    "content-length": file.size,
    "content-type": CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
    "cache-control": path.includes(`${sep}assets${sep}`)
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  });
  if (request.method === "HEAD") response.end();
  else createReadStream(path).pipe(response);
}

function loopbackRequestHost(request: IncomingMessage): boolean {
  try {
    const hostname = new URL(`http://${request.headers.host ?? ""}`).hostname;
    return isLocalConversationsHostname(hostname);
  } catch { return false; }
}

function sameRequestOrigin(request: IncomingMessage): boolean {
  if (typeof request.headers.origin !== "string") return true;
  try {
    return new URL(request.headers.origin).host === request.headers.host;
  } catch { return false; }
}

export async function createLocalWebServer(
  options: LocalWebServerOptions,
): Promise<LocalWebServer> {
  const webDirectory = resolve(options.webDirectory);
  const indexPath = resolve(webDirectory, "index.html");
  if (!(await regularFile(indexPath))) {
    throw new Error(`MinuCrew production web assets are missing: ${indexPath}`);
  }
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    denyEmbedding(response);
    void (async () => {
      if (!loopbackRequestHost(request)) {
        response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        response.end("Forbidden host\n");
        return;
      }
      if (!sameRequestOrigin(request)) {
        response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        response.end("Forbidden origin\n");
        return;
      }
      const url = new URL(request.url ?? "/", "http://minu.local");
      const mutation = request.method !== "GET" && request.method !== "HEAD";
      const durableConversationMessage = request.method === "POST"
        && /^\/conversations\/[^/]+\/messages$/.test(url.pathname);
      if (options.isQuiescing?.() && mutation && !durableConversationMessage) {
        response.writeHead(503, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        response.end(`${JSON.stringify({ error: "MinuCrew is restarting" })}\n`);
        return;
      }
      const target = isBrowserNavigation(url.pathname, request.method, request.headers.accept, request.headers["sec-fetch-dest"] as string | undefined)
        ? undefined : targetFor(url.pathname, options);
      if (target === options.conversationsEndpoint) {
        const session = options.authenticateBrowser(request.headers.cookie);
        if (!session) {
          response.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          response.end(`${JSON.stringify({ error: "Local browser session required" })}\n`);
          return;
        }
        if (session.renewalCookie) response.setHeader("set-cookie", session.renewalCookie);
        proxy(request, response, target, {
          authorization: `Bearer ${options.conversationsServiceToken}`,
          "x-minu-actor-id": session.identityId,
        });
      } else if (target) proxy(request, response, target, {}, true);
      else await serveStatic(request, response, webDirectory, url.pathname);
    })().catch((error) => {
      if (response.headersSent) response.destroy(error as Error);
      else {
        response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        response.end("Local web server error\n");
      }
    });
  });
  server.on("upgrade", (request, socket, head) => {
    const path = new URL(request.url ?? "/", "http://local").pathname;
    if (!loopbackRequestHost(request) || !sameRequestOrigin(request) || !request.headers.origin
      || options.isQuiescing?.() || !options.authenticateBrowser(request.headers.cookie)
      || !/^\/local\/conversations\/[\w-]+\/(terminals|browsers)\/[\w-]+\/socket$/.test(path)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); return;
    }
    // Fixed control listener only. Keep Origin for the control listener's own gate.
    const target = new URL(options.controlEndpoint);
    const upstream = proxyRequest({ hostname: target.hostname, port: target.port, path: request.url, method: "GET",
      headers: { ...request.headers, host: target.host } });
    upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
      socket.write(`HTTP/1.1 ${response.statusCode} Switching Protocols\r\n`);
      for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) socket.write(`${name}: ${Array.isArray(value) ? value.join(", ") : value}\r\n`);
      socket.write("\r\n");
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) upstreamSocket.write(head);
      upstreamSocket.pipe(socket); socket.pipe(upstreamSocket);
      socket.once("close", () => upstreamSocket.destroy()); upstreamSocket.once("close", () => socket.destroy());
      upstreamSocket.on("error", () => socket.destroy());
    });
    upstream.on("response", response => {
      const status = [401, 403, 409, 503].includes(response.statusCode ?? 0) ? response.statusCode! : 502;
      response.resume();
      socket.end(`HTTP/1.1 ${status} Work surface unavailable\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\nContent-Security-Policy: frame-ancestors 'none'\r\nX-Frame-Options: DENY\r\n\r\n`);
    }); upstream.on("error", () => socket.destroy());
    socket.once("close", () => upstream.destroy()); upstream.end();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? DEFAULT_WEB_PORT, options.host ?? "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolveListen();
    });
  });
  const address = server.address() as AddressInfo;
  let closed = false;
  return {
    endpoint: `http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}`,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => error ? reject(error) : resolveClose());
        for (const socket of sockets) socket.destroy();
      });
    },
  };
}
