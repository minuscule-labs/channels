import assert from "node:assert/strict";
import test from "node:test";
import { createServer, request } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createLocalWebServer } from "../src/local-web-server.ts";

test("Crew anti-embedding headers survive static/proxy/auth/lifecycle/error responses", async t => {
  const directory = await mkdtemp(join(tmpdir(), "crew-frame-headers-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "index.html"), "<main>Crew fixture</main>");
  const upstream = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer fixture-service");
    res.writeHead(302, {
      "content-type": "text/html", location: "/app/redirected",
      "content-security-policy": "default-src 'self'; frame-ancestors *",
      "x-frame-options": "SAMEORIGIN", "set-cookie": "upstream_cookie=fixture",
    });
    res.end("<script>document.body.dataset.untrusted='executed'</script>");
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  let upstreamClosed = false;
  t.after(async () => { if (!upstreamClosed) await new Promise<void>(resolve => upstream.close(() => resolve())); });
  let authenticated = true, quiescing = false;
  const endpoint = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const web = await createLocalWebServer({ conversationsEndpoint: endpoint, controlEndpoint: endpoint, webDirectory: directory,
    port: 0, conversationsServiceToken: "fixture-service", isQuiescing: () => quiescing,
    authenticateBrowser: () => authenticated ? { identityId: "human", renewalCookie: "renewed_cookie=fixture" } : undefined });
  t.after(() => web.close());
  function headers(response: Response) {
    assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    assert.equal(response.headers.get("x-frame-options"), "DENY");
  }
  for (const path of ["/", "/app/nested", "/missing.js"]) {
    const response = await fetch(web.endpoint + path); headers(response); assert.equal(response.status, 200);
  }
  const proxied = await fetch(web.endpoint + "/conversations/probe", { redirect: "manual" });
  headers(proxied); assert.equal(proxied.status, 302); assert.equal(proxied.headers.get("location"), "/app/redirected");
  assert.match(proxied.headers.get("content-security-policy")!, /default-src 'self'; frame-ancestors \*/);
  assert.match(proxied.headers.get("set-cookie")!, /renewed_cookie=fixture/);
  assert.doesNotMatch(proxied.headers.get("set-cookie")!, /upstream_cookie/);
  authenticated = false;
  const denied = await fetch(web.endpoint + "/conversations/probe"); headers(denied); assert.equal(denied.status, 401);
  quiescing = true;
  const restarting = await fetch(web.endpoint + "/local/probe", { method: "POST" }); headers(restarting); assert.equal(restarting.status, 503);
  quiescing = false; authenticated = true;
  const badOrigin = await fetch(web.endpoint + "/", { headers: { origin: "https://untrusted.test" } }); headers(badOrigin); assert.equal(badOrigin.status, 403);
  const badHost = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    const req = request(web.endpoint, { headers: { host: "untrusted.test" } }, res => { res.resume(); resolve(res); });
    req.on("error", reject); req.end();
  });
  assert.equal(badHost.statusCode, 403); assert.equal(badHost.headers["x-frame-options"], "DENY");
  assert.match(String(badHost.headers["content-security-policy"]), /frame-ancestors 'none'/);
  await new Promise<void>(resolve => upstream.close(() => resolve())); upstreamClosed = true;
  const unavailable = await fetch(web.endpoint + "/conversations/probe"); headers(unavailable); assert.equal(unavailable.status, 502);
});
