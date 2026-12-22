# MC-36 review evidence

## Boundaries checked

- The new bind option applies only to closed authenticated hosted ingress. Invalid hosts fail before state/Runtime startup. Default loopback, internal Core and standalone Team bind remain unchanged. The explicit network case tests unauthenticated and foreign Host/Origin denial plus internal-route exclusion.
- Build context uses a source allowlist and pinned Runtime archive/receipt. A real temporary Git fixture proves dirty checkout preservation, excluded credential files and stale/tampered input refusal. Exact app/Runtime lockfiles remain intact.
- Actual private temporary filesystem fixtures test absent/read-only/wrong-owner/unsafe directory refusal before state creation. No Dockerfile VOLUME permits anonymous-mount bypass. Named-volume copy-up seeds only a known private layout.
- Root review caught exit-versus-close handling: private output now drains on process close after stdout/stderr finish. Actual log files remain bounded/private; setup with an existing owner refuses before reading retained proof text.
- Health uses raw HTTP with the configured approved Host and an absolute two-second AbortSignal deadline. Node fetch ignored a custom Host in an initial fixture; the fixture and health request now use node:http without weakening server authentication.
- Actual installed-service smoke preserves original state during restore, explicitly selects a new recovered directory, tests access invalidation and requires explicit agent Enable/Start. The actual smoke executed successfully on final runtime image5f2859df: two accounts, published image, genuine Pi controlled-model turns, replacement persistence and stopped-service recovery/access invalidation passed.

## Focused checks

- `pnpm exec tsc -b packages/control`: passed.
- `node --test packages/control/dist/test/hosted-cli.test.js`:2 passed.
- `node --test packages/control/dist/test/hosted-server.test.js`:12 passed, including corrected real-network Host fixture.
- `node --test docker/test/packaging.test.mjs`:4 passed.
- `node --test scripts/release-ci.test.mjs`:30 passed after adding Linux-only Docker verification inside the existing verify job.
- Ruby YAML parsing confirmed the Docker step remains under verify and existing Runtime working-directory/cache ordering are intact. Compose config validation passed.
- First actual ARM image completed frozen installs, Control/web and all three Runtime builds, CLI help/import checks and exact harness assertions. That stale image was removed after storage exhaustion. Final ARM64 image `sha256:5f2859df6d57381ca6edb79f63045279adcab7c58f500fcbed18520febf3ccbc` and actual Compose smoke passed. Independent browser proof passed as recorded below; exact-source Linux x86 CI remains a parent gate. The host controller attachment-fixture correction ran against the unchanged final service/helper/model bytes; CI rebuilds the complete final source.

## Resolved local failure / storage handling

A helper edit initially invalidated the Runtime install cache and the Docker VM ran out of space. The final-stage copy subsequently needed additional room. Reordered helper COPY after expensive builds, preserved the new successful compiled branch and removed only the task's unreferenced stale image and exact obsolete cache IDs. No generalized prune, SDK/pin changes or unrelated resource deletion. Docker25 also rejected local logging max-file1 with its default compression; Compose now uses bounded max-file2. The successful smoke initially tried reading an orphan upload before attaching it; corrected the test to publish attachmentIds in a message before content access, preserving the product guard. A temporary inherited-build image still exhausted non-root reserved-block headroom; final lean runtime copy plus a harness symlink and retirement of its exclusively task-owned obsolete build subtree restored enough space for the smoke. Root subsequently retired positively identified prior proof artifacts and seven exact cache ancestry records from this thread, after checking their retained Dockerfiles/tarball/evidence and absent container references. Private receipt `/private/tmp/crew-old-proof-cache-cleanup.json` records that separate cleanup. Non-root writable headroom is now about724MB, enough for a fresh preview but limited for larger projects/rebuilds. Full record is in ignored private `.docker-evidence/` and parent handoff.

## Limits

Focused checks are not required exact-source CI. Local image is ARM64, not x86 emulation. Controlled Pi is the genuine installed harness against a loopback stand-in model, not proof of Codex/subscription/provider authentication. Public TLS, networking to other people, AWS target acceptance and off-device backup/restore policy remain unproven. Container shutdown does not guarantee active native work survives; stop/drain agents before maintenance. Docker volume backup alone is not disaster recovery.

## Independent browser receipt / final controller review

Parent independently passed two actual browser contexts on image5f28: owner setup → invitation → coworker account → Conversation UI → live human message → teammate reload persistence. No page errors; service remained healthy after browser closure. Safe screenshot `/private/tmp/crew-docker-ui-proof/crew-local-preview.png` was visually reviewed and `result.json` records exact ARM64 image. Unique test project/volume/alias cleaned; default preview untouched.

The final host-controller change additionally checks initial Docker logs against the setup proof before force-recreate, retaining the later check too, and derives architecture from actual image inspection. Syntax/diff review is the focused check; no service/model/image bytes changed or repeated app/browser suite. Parent will independently check first-boot private-proof behavior on the fresh default preview.
