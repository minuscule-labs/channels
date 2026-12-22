import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { renderInstall } from "../scripts/render-install.mjs";

test("Linux validates rendered systemd units and the actual Caddy configuration without activating services", { skip: process.env.CREW_TEST_LINUX_CONFIG !== "1" }, () => {
  assert.equal(process.platform, "linux");
  assert.ok(process.env.CREW_CADDY_PATH, "Provide an extracted Caddy binary");
  const root = mkdtempSync(join(tmpdir(), "crew-linux-config-"));
  const put = (path, content, mode = 0o644) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content, { mode }); };
  try {
    const bundle = join(root, "bundle"), image = join(root, "root");
    const runtimeCommit = JSON.parse(readFileSync(new URL("../../../runtime-source.json", import.meta.url))).commit;
    renderInstall({ ingress: "caddy", origin: "https://crew.example.com", crewCommit: "1".repeat(40), runtimeCommit, project: "demo", agents: ["builder=codex"], nodePath: process.execPath, pnpmPath: "/usr/bin/env" }, bundle);
    const units = join(image, "etc/systemd/system"); mkdirSync(units, { recursive: true });
    for (const name of ["minucrew.service", "minucrew-data.service", "minucrew-health.service", "minucrew-health.timer"]) cpSync(join(bundle, name), join(units, name));
    put(join(units, "caddy.service"), "[Unit]\nDescription=Package-service validation stand-in\n[Service]\nExecStart=/usr/bin/caddy run\n");
    mkdirSync(join(units, "caddy.service.d")); cpSync(join(bundle, "caddy-minucrew.conf"), join(units, "caddy.service.d/minucrew.conf"));
    for (const name of ["basic", "sysinit", "shutdown", "network-online", "local-fs", "multi-user", "timers"]) put(join(units, `${name}.target`), `[Unit]\nDescription=${name}\nDefaultDependencies=no\n`);
    // verify checks executable paths but does not execute them. Placeholders
    // stay inside this temporary root; the CI runner's /etc and services do not change.
    for (const path of [process.execPath, "/usr/bin/caddy", "/usr/local/lib/minucrew/check-data.sh"]) put(join(image, path), "#!/bin/sh\nexit 0\n", 0o755);
    execFileSync("systemd-analyze", [`--root=${image}`, "verify", "--man=no", ...["minucrew.service", "minucrew-data.service", "minucrew-health.service", "minucrew-health.timer", "caddy.service"].map(name => join(units, name))], { stdio: "pipe" });
    execFileSync(process.env.CREW_CADDY_PATH, ["validate", "--config", join(bundle, "Caddyfile"), "--adapter", "caddyfile"], { stdio: "pipe", env: { PATH: process.env.PATH, HOME: root, XDG_DATA_HOME: join(root, "xdg-data"), XDG_CONFIG_HOME: join(root, "xdg-config") } });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
