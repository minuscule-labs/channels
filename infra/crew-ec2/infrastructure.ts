import * as aws from "@pulumi/aws";
import { renderBootstrap, webPorts } from "./scripts/config.mjs";

export interface CrewConfig {
  webAccess?: "private" | "native" | "proxy";
  accountId: string; region: string; availabilityZone: string; amiId: string; instanceType: string; dataVolumeGiB: number;
}

export function createCrewInfrastructure(config: CrewConfig, stage: string) {
  const tags = { Application: "MinuCrew", Stage: stage };
  const retained = { protect: true, retainOnDelete: true };
  const vpc = new aws.ec2.Vpc("CrewVpc", { cidrBlock: "10.71.0.0/16", enableDnsHostnames: true, tags });
  const gateway = new aws.ec2.InternetGateway("CrewInternet", { vpcId: vpc.id, tags });
  const subnet = new aws.ec2.Subnet("CrewSubnet", { vpcId: vpc.id, availabilityZone: config.availabilityZone, cidrBlock: "10.71.1.0/24", tags });
  const routes = new aws.ec2.RouteTable("CrewRoutes", { vpcId: vpc.id, routes: [{ cidrBlock: "0.0.0.0/0", gatewayId: gateway.id }], tags });
  const association = new aws.ec2.RouteTableAssociation("CrewSubnetRoutes", { subnetId: subnet.id, routeTableId: routes.id });
  const security = new aws.ec2.SecurityGroup("CrewIngress", { vpcId: vpc.id, description: "Future direct HTTPS and ACME; administration through SSM", ingress: webPorts(config.webAccess).map(port => ({ protocol: "tcp", fromPort: port, toPort: port, cidrBlocks: ["0.0.0.0/0"] })), egress: [{ protocol: "-1", fromPort: 0, toPort: 0, cidrBlocks: ["0.0.0.0/0"] }], tags });
  const data = new aws.ebs.Volume("CrewData", { availabilityZone: config.availabilityZone, encrypted: true, type: "gp3", size: config.dataVolumeGiB, tags }, retained);
  const backup = new aws.s3.Bucket("CrewBackups", { forceDestroy: false, tags }, retained);
  new aws.s3.BucketPublicAccessBlock("CrewBackupsPrivate", { bucket: backup.id, blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true }, retained);
  new aws.s3.BucketVersioning("CrewBackupVersions", { bucket: backup.id, versioningConfiguration: { status: "Enabled" } }, retained);
  new aws.s3.BucketServerSideEncryptionConfiguration("CrewBackupEncryption", { bucket: backup.id, rules: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } }] }, retained);
  new aws.s3.BucketPolicy("CrewBackupTransport", { bucket: backup.id, policy: backup.arn.apply(arn => JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Deny", Principal: "*", Action: "s3:*", Resource: [arn, `${arn}/*`], Condition: { Bool: { "aws:SecureTransport": "false" } } }] })) }, retained);
  const role = new aws.iam.Role("CrewInstanceRole", { assumeRolePolicy: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "ec2.amazonaws.com" }, Action: "sts:AssumeRole" }] }), tags });
  const ssmPolicy = new aws.iam.RolePolicyAttachment("CrewSsmAccess", { role: role.name, policyArn: "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore" });
  const profile = new aws.iam.InstanceProfile("CrewInstanceProfile", { role: role.name, tags });
  const instance = new aws.ec2.Instance("CrewServer", { ami: config.amiId, instanceType: config.instanceType, subnetId: subnet.id, associatePublicIpAddress: true, vpcSecurityGroupIds: [security.id], iamInstanceProfile: profile.name, disableApiTermination: true,
    metadataOptions: { httpTokens: "required", httpEndpoint: "enabled", httpPutResponseHopLimit: 1 },
    creditSpecification: config.instanceType.startsWith("t3") ? { cpuCredits: "standard" } : undefined,
    rootBlockDevice: { encrypted: true, volumeType: "gp3", volumeSize: 30, deleteOnTermination: true },
    userData: data.id.apply(renderBootstrap), userDataReplaceOnChange: false, tags,
  }, { dependsOn: [association, ssmPolicy], protect: true });
  new aws.ec2.VolumeAttachment("CrewDataAttachment", { deviceName: "/dev/sdf", volumeId: data.id, instanceId: instance.id, stopInstanceBeforeDetaching: true });
  const address = new aws.ec2.Eip("CrewAddress", { domain: "vpc", instance: instance.id, tags });
  return { instanceId: instance.id, publicIp: address.publicIp, dataVolumeId: data.id, backupBucket: backup.id, region: config.region, availabilityZone: config.availabilityZone };
}
