# MC30 review record

## Findings addressed before handoff

| Finding | Resolution / evidence |
| --- | --- |
| SST rejects top-level imports in configuration | Async `app` and `run` use dynamic imports; pinned SST provider initialization and actual config boundary test passed. |
| A selected shell profile could target the wrong account | Explicit expected account input feeds provider `allowedAccountIds`; test verifies the actual provider configuration. Operator must still confirm profile before any cloud command, because SST backend setup can precede provider checks. |
| Raw EC2 user data has a 16 KiB limit | Renderer enforces UTF-8 byte length. Actual generated script is 7,304 bytes; test checks syntax and multibyte overflow refusal. |
| Boot could start before public route association or SSM permissions | Instance explicitly depends on both resources; mocked actual resource options verify the dependencies. |
| Retaining only the bucket could abandon its security/versioning settings | Bucket, public-access block, versioning, encryption and TLS policy all have protection and retention. Actual graph test verifies each resource's options and settings. |
| Disk names alone can select the wrong volume | Utility requires configured EBS by-id target and matching NVMe serial. Guard tests reject mismatched identity before any action. |
| Empty-output probes could hide command failures | Holder/content `find`, swap realpath and mount inspection statuses are checked. Failure injection demonstrates refusal before format/mount/directory actions. |
| Root-filesystem fallback or wrong post-mount source could receive state | Mountpoint must be real, empty and unmounted; new directory creation follows exact source/ext4 verification. Tests cover occupied/symlink/busy targets and wrong source/type. |
| Existing volume contents/ownership could be overwritten | Existing-volume operation accepts ext4 only, never formats or creates/chowns directories. UID/GID matching across replacement hosts remains explicit operator work before MC31. |
| New CI step interrupted an existing YAML mapping | Moved the Runtime working-directory field back onto its original install step. Parsed YAML with duplicate-key rejection and verified both step directories. |
| First required CI failed the existing pinned-Runtime release guard | Run `47536614939`, source `a5a5fd7`, failed both verification jobs because the new infrastructure cache entry interrupted the asserted Channels/Runtime lockfile adjacency. Root reproduced the failure at `scripts/release-ci.test.mjs:132`. Moved only the infrastructure cache entry after the existing pair; the assertion remains unchanged. Exact failing case and all 30 affected-file cases passed, as did YAML duplicate-key/step-directory validation. Fix-forward required CI remains pending. |
| S3 V2 constructors emitted deprecation warnings | Used the pinned provider's current Bucket/Versioning/Encryption resource constructors; focused graph test and typecheck passed afterward. |

## Independent root evidence received

Root reviewed resource definitions/operator scope, passed the current typecheck, ran four guard cases on disposable Linux without network/host disk access, parsed unique workflow keys/step directories and passed diff checks. The author subsequently reran the affected disk/config checks after additional test/host-guard refinements. Final source acceptance and required CI are not implied by this review record.

Root then independently ran the actual resource-graph and actual SST configuration tests on the frozen source: two cases passed, approximately 472 ms total. Root found no remaining source blockers and accepted the source for the scoped PR/required-CI workflow. This does not establish a deployed target or replace required CI.

After the first required-CI failure described above, the writer applied only the cache-order correction and related evidence updates. The first source's CI failure is not waived. No assertion, application code or infrastructure definition was changed by this correction, and no broad local suite was repeated.

## Limits retained deliberately

No AWS provisioning/account inspection or actual block-device mutation has occurred. Config validation does not verify a real AMI's owner/SSM support; the chosen target must do so. No signature is not evidence of empty sectors. Retention is not backup; backup transport/scheduling/retention policy, application install, automount, HTTPS, logging, workload drain, multiplayer and target restore remain later slices. S3 TLS/private/versioning policy is already part of this foundation. The original all-in-one checkpoint is preserved intact.
