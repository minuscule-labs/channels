/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  async app(input) {
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(input.stage)) throw new Error("Use an explicit simple stage name");
    const { loadConfig } = await import("./scripts/config.mjs");
    const config = loadConfig();
    return { name: "minucrew-ec2", home: "aws", removal: "retain", protect: true,
      providers: { aws: { version: "7.55.0", region: config.region as import("@pulumi/aws").Region, allowedAccountIds: [config.accountId] } } };
  },
  async run() {
    const { loadConfig } = await import("./scripts/config.mjs");
    const config = loadConfig();
    if (/^0+$/.test(config.accountId)) throw new Error("Replace the example AWS account ID before an AWS diff/deploy");
    if (/^ami-0+$/.test(config.amiId)) throw new Error("Replace the example AMI with an explicitly verified Ubuntu 24.04 x86-64 image");
    const { createCrewInfrastructure } = await import("./infrastructure.js");
    return createCrewInfrastructure(config, $app.stage);
  },
});
