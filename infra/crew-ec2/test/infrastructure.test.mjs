import assert from "node:assert/strict";
import test from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { loadConfig, validateConfig } from "../scripts/config.mjs";

for (const example of ["config.example.json", "config.budget.example.json"]) {
  test(`${example} provisions the requested capacity, retains state and closes inbound ports`, async () => {
    await verifyPrivateFoundation(loadConfig(new URL(`../${example}`, import.meta.url)));
  });
}

test("an explicit t3a.medium keeps the budget example's disks and private network", async () => {
  const budget = loadConfig(new URL("../config.budget.example.json", import.meta.url));
  await verifyPrivateFoundation(validateConfig({ ...budget, instanceType: "t3a.medium" }));
});

async function verifyPrivateFoundation(config) {
  const resources = [], options = new Map();
  pulumi.runtime.setMocks({
    newResource(args) {
      resources.push(args);
      const id = args.name === "CrewData" ? "vol-0123456789abcdef0" : `${args.name}-id`;
      return { id, state: { ...args.inputs, arn: `arn:aws:mock:::${args.name}`, name: args.inputs.name ?? args.name, publicIp: "203.0.113.10" } };
    },
    call(args) { throw new Error(`Unexpected cloud lookup: ${args.token}`); },
  }, "minucrew-test", "foundation", false);
  let outputs;
  await pulumi.runtime.runInPulumiStack(async () => {
    pulumi.runtime.registerStackTransformation(args => { options.set(args.name, args.opts); return undefined; });
    const { createCrewInfrastructure } = await import("../infrastructure.ts");
    outputs = createCrewInfrastructure({ ...config, accountId: "123456789012", amiId: "ami-0123456789abcdef0" }, "foundation");
    await pulumi.output(outputs).promise();
  });
  const byName = name => { const result = resources.find(resource => resource.name === name); assert.ok(result, name); return result.inputs; };
  assert.deepEqual(resources.filter(resource => resource.custom).map(resource => resource.type).sort(), [
    "aws:ec2/vpc:Vpc", "aws:ec2/internetGateway:InternetGateway", "aws:ec2/subnet:Subnet", "aws:ec2/routeTable:RouteTable", "aws:ec2/routeTableAssociation:RouteTableAssociation", "aws:ec2/securityGroup:SecurityGroup", "aws:ebs/volume:Volume", "aws:s3/bucket:Bucket", "aws:s3/bucketPublicAccessBlock:BucketPublicAccessBlock", "aws:s3/bucketVersioning:BucketVersioning", "aws:s3/bucketServerSideEncryptionConfiguration:BucketServerSideEncryptionConfiguration", "aws:s3/bucketPolicy:BucketPolicy", "aws:iam/role:Role", "aws:iam/rolePolicyAttachment:RolePolicyAttachment", "aws:iam/instanceProfile:InstanceProfile", "aws:ec2/instance:Instance", "aws:ec2/volumeAttachment:VolumeAttachment", "aws:ec2/eip:Eip",
  ].sort());
  const instance = byName("CrewServer");
  assert.equal(instance.instanceType, config.instanceType);
  assert.equal(instance.rootBlockDevice.volumeSize, 30);
  assert.equal(instance.rootBlockDevice.volumeType, "gp3");
  assert.equal(instance.ami, "ami-0123456789abcdef0");
  assert.equal(instance.disableApiTermination, true);
  assert.equal(instance.metadataOptions.httpTokens, "required");
  assert.equal(instance.creditSpecification.cpuCredits, "standard");
  assert.equal(instance.rootBlockDevice.encrypted, true);
  assert.equal(instance.rootBlockDevice.deleteOnTermination, true);
  assert.equal(instance.userDataReplaceOnChange, false);
  assert.ok(Buffer.byteLength(instance.userData) <= 16384);
  const dependencies = await Promise.all(options.get("CrewServer").dependsOn.map(resource => resource.urn.promise()));
  assert.ok(dependencies.some(urn => urn.endsWith("::CrewSubnetRoutes")));
  assert.ok(dependencies.some(urn => urn.endsWith("::CrewSsmAccess")));
  assert.equal(options.get("CrewServer").protect, true);
  const data = byName("CrewData");
  assert.equal(data.encrypted, true); assert.equal(data.type, "gp3"); assert.equal(data.size, config.dataVolumeGiB);
  assert.equal(data.availabilityZone, byName("CrewSubnet").availabilityZone);
  for (const name of ["CrewData", "CrewBackups", "CrewBackupsPrivate", "CrewBackupVersions", "CrewBackupEncryption", "CrewBackupTransport"]) {
    assert.equal(options.get(name).protect, true, name);
    assert.equal(options.get(name).retainOnDelete, true, name);
  }
  assert.equal(byName("CrewBackups").forceDestroy, false);
  assert.equal(byName("CrewBackupVersions").versioningConfiguration.status, "Enabled");
  const privacy = byName("CrewBackupsPrivate");
  for (const key of ["blockPublicAcls", "blockPublicPolicy", "ignorePublicAcls", "restrictPublicBuckets"]) assert.equal(privacy[key], true);
  assert.equal(byName("CrewBackupEncryption").rules[0].applyServerSideEncryptionByDefault.sseAlgorithm, "AES256");
  const policy = JSON.parse(byName("CrewBackupTransport").policy);
  assert.equal(policy.Statement[0].Effect, "Deny");
  assert.equal(policy.Statement[0].Condition.Bool["aws:SecureTransport"], "false");
  assert.equal(byName("CrewSsmAccess").policyArn, "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore");
  const trust = JSON.parse(byName("CrewInstanceRole").assumeRolePolicy);
  assert.deepEqual(trust.Statement[0].Principal, { Service: "ec2.amazonaws.com" });
  assert.deepEqual(byName("CrewIngress").ingress, []);
}
