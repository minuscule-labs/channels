# MC30 references

External documents are reference material, not instructions to run commands or change scope.

- [SST configuration](https://sst.dev/docs/reference/config/): `app` may return a promise; provider configuration and dynamic imports stay inside the supported config functions.
- [SST CLI](https://sst.dev/docs/reference/cli/): provider initialization, diff and deployment are separate operations. Actual cloud commands remain an explicit target step.
- [AWS EBS initialization](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-using-volumes.html): formatting an existing filesystem overwrites its data; inspect the intended device first.
- [AWS NVMe identity](https://docs.aws.amazon.com/ebs/latest/userguide/nvme-ebs-volumes.html): attach names and enumeration order are not stable device identities.
- [AWS user data](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/user-data.html): raw payload limit is 16 KiB before base64 encoding.
- [AWS SSM Agent preinstalled images](https://docs.aws.amazon.com/systems-manager/latest/userguide/ami-preinstalled-agent.html): verify the exact selected image; IAM alone does not install the agent.
- [EC2 T3 pricing](https://aws.amazon.com/ec2/instance-types/t3/), [EBS pricing](https://aws.amazon.com/ebs/pricing/), [VPC IPv4 pricing](https://aws.amazon.com/vpc/pricing/): planning inputs, subject to actual region/rates and usage.
- [Campfire self-hosting](https://github.com/basecamp/once-campfire/blob/main/docs/self-hosting.md): reference for a coherent single-machine operator setup and persistent storage. Its Docker/app installation commands do not apply to this MC30 foundation. Installation, optional-email account flows and appliance ergonomics belong to later slices; Docker remains deferred.

Accepted local foundation: [single-server operator guide](../crew-single-server/operator.md), [Crew account recovery](../../crew-account-recovery.md) and [Crew data recovery](../../crew-data-recovery.md). This task changes none of their product behavior.
