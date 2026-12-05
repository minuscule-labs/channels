import {defineConfig,devices} from "@playwright/test";
const port=Number(process.env.MINU_TEST_HOSTED_PORT??59542),fixture=Number(process.env.MINU_TEST_HOSTED_FIXTURE_PORT??59543);
export default defineConfig({testDir:"./test-hosted-app",fullyParallel:false,workers:1,retries:0,timeout:90_000,
  use:{actionTimeout:15_000,baseURL:`http://127.0.0.1:${port}`,trace:"retain-on-failure"},projects:[{name:"chromium",use:{...devices["Desktop Chrome"]}}],
  webServer:{command:"node test-hosted-app/fixture-server.mjs",url:`http://127.0.0.1:${fixture}/ready`,reuseExistingServer:false,timeout:20_000,env:{MINU_TEST_HOSTED_PORT:String(port),MINU_TEST_HOSTED_FIXTURE_PORT:String(fixture)}}});
