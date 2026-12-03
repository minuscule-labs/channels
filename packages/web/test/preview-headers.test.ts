import { expect, it, vi } from "vitest";
import { createServer as httpServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer, preview } from "vite";

it("Vite development and preview deny embedding on HTML, proxy redirects and errors", async () => {
  const directory = await mkdtemp(join(tmpdir(), "crew-vite-headers-"));
  const upstream = httpServer((_req, res) => {
    if (_req.url === "/local/failure") { res.destroy(); return; }
    res.writeHead(302, { "content-security-policy": "default-src 'self'; frame-ancestors *", "x-frame-options": "SAMEORIGIN", location: "/app/redirected", "set-cookie": "fixture_cookie=preserved" });
    res.end("proxy fixture");
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  const target = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  vi.stubEnv("VITE_CHANNELS_PROXY_TARGET", target);
  vi.stubEnv("VITE_CHANNELS_CONTROL_PROXY_TARGET", target);
  await writeFile(join(directory, "index.html"), "<main>Vite header fixture</main>");
  try {
    for (const mode of ["development", "preview"] as const) {
      const common = { configFile: resolve("vite.config.ts"), mode: "test", logLevel: "silent" as const };
      const server = mode === "development"
        ? await createServer({ ...common, root: directory, server: { host: "127.0.0.1", port: 0 } })
        : await preview({ ...common, build: { outDir: directory }, preview: { host: "127.0.0.1", port: 0 } });
      try {
        if ("listen" in server) await server.listen();
        const origin = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
        const proxies = "listen" in server ? server.config.server.proxy : server.config.preview.proxy;
        expect((proxies!["/conversations"] as { target: string }).target).toBe(target);
        for (const path of ["/", "/app/nested", "/conversations/probe", "/local/probe", "/local/failure"]) {
          const response = await fetch(origin + path, { redirect: "manual" });
          expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
          expect(response.headers.get("x-frame-options")).toBe("DENY");
          if (path.endsWith("failure")) expect(response.status).toBe(500);
          if (path.endsWith("probe")) {
            expect(response.status).toBe(302);
            expect(response.headers.get("location")).toBe("/app/redirected");
            expect(response.headers.get("set-cookie")).toBe("fixture_cookie=preserved");
            expect(response.headers.get("content-security-policy")).toContain("default-src 'self'; frame-ancestors *");
          }
        }
      } finally {
        await server.close();
      }
    }
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 15_000);
