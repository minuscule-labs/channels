# Local Docker/Compose preview

This preview runs the existing hosted Crew UI and accounts on your computer. It is separate from native Crew data and the pending AWS installation. Docker Engine with Compose v2, Git and Node22.17.1+ on the host are required. The final runtime stage excludes compiler tools and pins Node22, pnpm8.15.5, CodexCLI0.167.0 and the existing Runtime commit (including Pi0.84.3). It builds all three Runtime adapter modules; Claude Code's external harness is not installed by this image. Choose Codex or Pi for the supplied preview.

The retained experimental preview volume is **not** an automatic upgrade target for the v0.0.60 reconciliation. Its old Crew `0023_team_join_receipts` ledger collides with released main's `0023_agent_autonomy`; current Crew receipts now occupy `0024`. Keep that volume and its backups intact. Rebuilding an image does not reconcile this experimental ledger. Use its matching prior Crew source to inspect or recover it until a separate upgrade path is reviewed. Fresh state is an explicit operator choice, never an instruction to delete or overwrite the retained volume. See the [source reconciliation compatibility record](../crew-main-sync-v60/author-summary.md).

From this checkout, with the Runtime Git repository beside the primary Channels checkout:

```bash
node docker/prepare.mjs
# Or: node docker/prepare.mjs --runtime-repo /absolute/path/to/runtime
docker compose config --quiet
docker compose up --build -d
docker compose ps
docker compose exec crew node /opt/crew/app/docker/operator.mjs info
docker compose exec crew node /opt/crew/app/docker/operator.mjs setup
```

Preparation reads only the exact `runtime-source.json` Git object, even when the Runtime checkout has uncommitted work. It writes ignored `.docker-context/` source plus a content receipt; the build refuses stale/tampered input. It excludes Git metadata, dependency trees, credential directories and sensitive file names. Inspect tracked source before publishing your own image; file filtering cannot identify every possible secret embedded in source. No credentials or secret build arguments are required.

Open the private one-time setup link returned by the last command. Choose your own account name/password and workspace name. An existing owner makes this command refuse, so it cannot return an old consumed setup proof. Sign in later at `http://localhost:47415/team/sign-in`. Create shareable invitation links inside Crew for additional accounts; no email service is required. Publishing stays `127.0.0.1:47415`, so another person's computer cannot reach this local preview. Remote HTTPS/team deployment is a separate host acceptance step.

For a different host port, set `CREW_PORT` consistently for every Compose operation, for example `CREW_PORT=47425 docker compose up -d`. That also changes Crew's approved origin. Retained state refuses an accidental origin change; choose the port before first owner setup. Do not expose the container port directly or change publishing to all interfaces.

## Agents and project files

New installations start with no agents. Create one during owner setup or later under **Workspace settings → Workspace agents**. Sign in to the chosen harness inside the running container and select **Refresh list** in Crew. For example, use one of these commands.

```bash
docker compose exec crew codex login --device-auth
# Or use Pi’s interactive provider login
docker compose exec crew pi
```

To preconfigure agents, optionally set `CREW_AGENTS='["builder=pi"]'` for Compose operations. Leaving it unset preserves existing agents. Login material belongs in the private persisted harness HOME; never copy your host `.codex`, `.pi`, `.aws` or provider keys into build inputs or pass keys as Docker build arguments. An interactive provider flow requiring a browser or subscription remains your explicit action. A local controlled model in the disposable smoke is an installation test, not an external provider login.

The fixed non-root service account is UID/GID10001. Code and tools are image-owned; HOME is `/var/lib/crew/home`, project files are under `/var/lib/crew/projects/workspace`, and Crew state is `/var/lib/crew/state`. To add project files, clone into the existing empty default workspace path as the container account: `docker compose exec crew git clone <your-project-url> /var/lib/crew/projects/workspace`. Keep that root stable after first initialization; the retained hosted profile pins it. An alternate `CREW_PROJECT` must already exist and be selected before first initialization of an explicitly new state, not switched casually on retained state. Source changes made by agents persist in the volume; they are not included in Crew data backup bundles.

One named Compose volume contains private state, HOME, projects, bounded local logs and backup bundles. Bare `docker run` without an explicit data mount refuses. Unknown volumes, wrong ownership, symlinked/private-permission mismatches and a read-only mount refuse; entrypoint never recursively chowns/adopts your data. Do not mount an existing native Crew data directory here. `docker compose down` preserves the volume. **`docker compose down --volumes` deletes it.**

## Private diagnostics and restarts

```bash
docker compose logs --tail 20 crew
docker compose exec crew tail -n 100 /var/lib/crew/logs/application.log
```

Ordinary Docker logs contain only safe lifecycle records. Full application stdout/stderr (which can include first-owner links) stays in private0600 files, rotated across three files of up to5MiB each. Inspect them only in a trusted operator terminal; do not paste them into tickets or enable centralized raw log shipping. Health uses bounded internal HTTP status and never prints a proof. This is readiness, not a complete dependency/provider diagnosis.

Stop agents and let their work finish in Crew before replacing/stopping a container. `docker compose stop crew` forwards termination; Docker init and the bounded supervisor prevent indefinite shutdown, but a forced stop or timeout can interrupt native work. Restart/replacement preserves stored data and harness HOME, not a promise that in-flight execution continues. Reconcile agent status before starting work again. Automated upgrades, restart orchestration and backup scheduling remain later work.

## Stopped-service backup and access recovery

Use unique names; existing/partial destinations are refused and preserved. These commands never stop/restart Crew automatically. A running writer causes the offline operation to refuse.

```bash
docker compose stop crew
docker compose run --rm --no-deps crew operator backup --name before-change
docker compose run --rm --no-deps crew operator recover-account --account your-account-name
# Start explicitly only after the command succeeds and its output is reviewed.
docker compose up -d
```

The recovery link is sensitive and goes only to your explicit terminal. Open it to set a new password, then sign in. Account recovery and database restore are separate operations. Backup bundles are private under `/var/lib/crew/backups/before-change`; a bundle in the same Docker volume is not off-device disaster protection. Copy it to separately protected storage and test a restore before relying on it. This preview does not back up project files, harness HOME/provider credentials or native agent history.

Restore stages a new state directory instead of overwriting the original:

```bash
docker compose stop crew
docker compose run --rm --no-deps crew operator restore --name before-change --target trial
CREW_STATE=state-restored-trial docker compose run --rm --no-deps crew operator recover-account --account your-account-name
CREW_STATE=state-restored-trial docker compose up -d --force-recreate
```

Use `CREW_STATE=state-restored-trial` consistently thereafter. Original `/var/lib/crew/state` remains preserved and must stay stopped/isolated; do not run two copies of the same recovered workspace as independent authorities. Restored sessions/password access are invalidated. Issue reset links for each account offline. Restored agents are disabled; inspect the recovered conversations, explicitly Enable the configured workspace agents, then Start fresh. No native session continuation or project rollback is promised. A failed backup/restore does not trigger any restart; preserve sources and incomplete destinations and use a new target after diagnosis.

## Maintainer verification

```bash
node --test docker/test/packaging.test.mjs
node docker/prepare.mjs --runtime-repo ../runtime
docker compose config --quiet
docker build --tag minucrew-preview:local .
node docker/test/smoke.mjs
```

The smoke owns a unique project, random host port and disposable volume, then removes only those resources. It creates two test accounts, a conversation/image and genuine installed Pi turns against a credential-free loopback model; it tests replacement persistence and stopped-service recovery. It never touches the default owner's volume. Local ARM proof and required Linux x86 CI are separate. Public TLS, AWS provisioning, real external-provider authentication and a production off-server recovery drill remain pending gates.

The local proof host reached Docker VM capacity, including filesystem blocks reserved from non-root users. Check Docker storage headroom before starting real work; a successful root image build does not establish writable space for UID10001. Task-only obsolete images/cache were retired without pruning other projects. Root additionally retired exact prior proof images and seven exact cache ancestry records, positively matched to this thread's retained Dockerfiles/tarball/evidence with no container references; private receipt: `/private/tmp/crew-old-proof-cache-cleanup.json`. Non-root available capacity is now about724MB, enough for a fresh local preview but tight for larger projects or rebuilds. Review additional headroom before substantial agent work.

Independent review on image5f28 used two actual browser contexts: owner setup, invitation/account joining, Conversation UI, live human messaging and teammate reload persistence all passed, with no page errors and service healthy after browser closure. The safe screenshot was visually reviewed at `/private/tmp/crew-docker-ui-proof/crew-local-preview.png`; its disposable project/volume/alias were cleaned. The default preview remained untouched by those tests.
