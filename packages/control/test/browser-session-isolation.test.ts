import assert from "node:assert/strict";
import test from "node:test";
import { LocalControlBrowserSessions } from "../src/session.ts";

for (const persistent of [false, true]) {
  test(`development and installed browser sessions coexist on one host (persistent=${persistent})`, () => {
    const installed = new LocalControlBrowserSessions({
      browserUrl: "http://minu-channels.localhost:47412", currentHumanIdentityId: "installed-human",
      ...(persistent ? { sessionKey: Buffer.alloc(32, 1) } : {}),
    });
    const development = new LocalControlBrowserSessions({
      browserUrl: "http://minu-channels.localhost:47512", currentHumanIdentityId: "development-human",
      ...(persistent ? { sessionKey: Buffer.alloc(32, 2) } : {}),
    });
    const exchange = (sessions: LocalControlBrowserSessions) => {
      const launch = new URL(sessions.issueLaunchUrl(sessions.browserOrigin));
      return sessions.exchangeLaunchCode(launch.searchParams.get("code")!)!.cookie.split(";", 1)[0]!;
    };
    const installedCookie = exchange(installed);
    const developmentCookie = exchange(development);
    assert.match(installedCookie, /^minu_local_session=/, "keep the installed app's existing cookie name");
    assert.match(developmentCookie, /^minu_local_session_47512=/);
    // Model browser replacement by cookie name; signing into dev must retain the installed session.
    const jar = new Map<string, string>();
    for (const cookie of [installedCookie, developmentCookie]) jar.set(cookie.slice(0, cookie.indexOf("=")), cookie);
    assert.equal(jar.size, 2);
    const header = [...jar.values()].join("; ");
    assert.equal(installed.authenticate(header)?.identityId, "installed-human");
    assert.equal(development.authenticate(header)?.identityId, "development-human");
    assert.equal(installed.authenticate(developmentCookie), undefined);
    assert.equal(development.authenticate(installedCookie), undefined);
    jar.set("minu_local_session_47512", exchange(development));
    assert.equal(installed.authenticate([...jar.values()].join("; "))?.identityId, "installed-human");
  });
}
