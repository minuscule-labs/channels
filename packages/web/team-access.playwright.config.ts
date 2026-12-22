import { defineConfig, devices } from "@playwright/test";

const teamPort = Number(process.env.MINU_TEST_TEAM_PORT ?? 59432);
const fixturePort = Number(process.env.MINU_TEST_TEAM_FIXTURE_PORT ?? 59433);

export default defineConfig({
  testDir: "./test-team-access",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  use: { baseURL: `http://127.0.0.1:${teamPort}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node test-team-access/fixture-server.mjs",
    url: `http://127.0.0.1:${fixturePort}/ready`,
    reuseExistingServer: false,
    timeout: 20_000,
    env: { MINU_TEST_TEAM_PORT: String(teamPort), MINU_TEST_TEAM_FIXTURE_PORT: String(fixturePort) },
  },
});
