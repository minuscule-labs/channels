# MC-36 references

- Approved checklist: [plan.md](plan.md), owner “Let's go with that,” base `eb1711fc8daaeeffaa027964d01c679b28001dc4`.
- `runtime-source.json`: existing accepted Runtime `c94c0e94f60d52e433560218cd7b662e0482bec2`; preparation reads Git objects, never mutates the dirty Runtime checkout.
- Existing Crew setup/account routes: `packages/control/src/{hosted-cli,hosted,team-access-server,team-auth,team-account}.ts`; access and data recovery stay separate through shipped `hosted-account-recovery.ts`/`hosted-data-recovery.ts`.
- Existing controlled Pi pattern: `scripts/smoke-release-pi.mjs`; reuse models/settings plus the genuine installed Pi CLI without invoking its entire release/local-app harness.
- Closed hosted ingress and HTTP fixtures: `hosted-server.ts`, `hosted-authorization.ts`, `hosted-http-fixture.ts`; protected calls carry actual authenticated account/service expectations.
- Existing Notes reference is the current invitation route `/Users/davidkennedy/Workspaces/minuscule-labs/notes/src/frontend/routes/invite.$token.tsx`: preview, explicit sign-in/acceptance and unavailable states informed prior Crew access work. No Notes email restriction is introduced into this package.
- Node base: `node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c`. Registry manifest inspection confirmed an OCI multi-platform index including linux/amd64 and linux/arm64/v8; harness versions are locked separately and checked in the build.
- [Docker named volumes](https://docs.docker.com/engine/storage/volumes/): volume ownership/copy-up is additionally checked by the actual preview rather than inferred from template text.
- Prior native host plans remain [MC-30 foundation](../crew-ec2-foundation/plan.md) and [MC-31 install/HTTPS](../crew-install-https/plan.md). Docker never calls their EBS/systemd helpers or disables their guards.
