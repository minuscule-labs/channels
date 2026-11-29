# Local UI development alongside production

Use a copied-data preview to review UI changes without publishing a release, changing the version or upgrading the installed app. Production can stay running throughout snapshot creation and preview use.

## Start a preview

Use Node.js 22.16+ and pnpm 8.15.5 in a clean source checkout containing the changes you want to review. The preview does not need a sibling Runtime checkout, Pi authentication or model credentials.

```bash
pnpm install --frozen-lockfile

# One-time snapshot. Leave the installed production service running.
pnpm dev:snapshot

# Build the source backend and start the UI with live refresh.
pnpm dev:preview
```

The snapshot command defaults to `~/.minu/channels` as its read-only source and creates a new `~/.minu/channels-preview`. It refuses to overwrite an existing directory. The preview opens a one-time authenticated launch URL; use that first, rather than navigating straight to the app before login. Add `--no-open` to print it instead of opening the browser. Treat that URL as private.

| Instance | Data | Browser | Internal ports |
| --- | --- | --- | --- |
| Installed production | `~/.minu/channels` | `http://minu-channels.localhost:47412/` | 47410, 47411 |
| Copied-data preview | `~/.minu/channels-preview` | `http://localhost:47512/` | 47510, 47511 |

Keep those browser hostnames distinct: cookies are shared across ports on the same hostname. The preview generates its own browser signing key and shows **Local preview · copied data · agents disabled** above the main content. All listeners bind to loopback. No background service or login item is installed for the preview.

## Iterate and restart

Keep the preview running while changing web components; Vite refreshes the UI. For backend changes, press Ctrl-C in the preview terminal and rerun `pnpm dev:preview`. The build is incremental and the copied data survives. Ctrl-C stops only the preview. If a preview was started in the background for you, identify its control-listener PID with `lsof -nP -iTCP:47511 -sTCP:LISTEN`, then send `kill -INT <that-pid>` before starting a new foreground preview. Use your chosen control port if you changed it.

Run the smallest affected test files and relevant type checks while developing. Use a focused browser check when the change involves interaction or browser APIs. Review screenshots or the live preview, batch approved changes, and only then prepare a release. Required CI and exact-artifact acceptance still apply when releasing.

The existing `pnpm dev` command is a different mode: it uses `~/.minu/channels-dev` and real agent adapters. `pnpm dev:review` is a disposable seeded simulation. Neither is the copied-data preview. Do not run them simultaneously on the default development ports.

## Refresh from production

Stop only the preview and preserve its current copy if you want its test edits. Then take another snapshot into a new directory:

```bash
# Ctrl-C in the preview terminal first. Production remains running.
pnpm dev:snapshot --destination "$HOME/.minu/channels-preview-next"
pnpm dev:preview --data-dir "$HOME/.minu/channels-preview-next"
```

Use a fresh destination each time; there is no automatic replacement or merge back into production. Once you no longer need an old preview, remove only that explicitly selected preview directory while it is stopped. `pnpm dev:reset` targets the separate `channels-dev` directory and does not reset copied previews.

For a non-default production data directory:

```bash
pnpm dev:snapshot --source /absolute/production-data --destination /absolute/new-preview-data
pnpm dev:preview --data-dir /absolute/new-preview-data
```

If development ports are already occupied, choose three distinct unused ports:

```bash
pnpm dev:preview --conversations-port 47610 --control-port 47611 --web-port 47612
```

A port conflict fails startup rather than silently selecting another port.

## What is copied and isolated

- SQLite's online backup API copies committed public and private database state, including committed WAL data, through read-only source connections. It does not stop production, checkpoint its databases or copy live lock files.
- The local profile and available attachment files are copied. Symbolic links in attachments are skipped. The copy contains private conversations; keep it local and out of Git.
- Production browser keys, service state, run locks, diagnostics, Runtime files and old backups are not copied. API credentials are removed from the copied private database, so production keys cannot authenticate to the preview.
- Copied workspace roots point to empty folders inside the preview directory; linked Notes folder identifiers are cleared. Authored Skill publication is disabled.
- No real Runtime adapters are loaded or registered. Startup recovery, Start/Replace, addressed-message execution and native delegation cannot execute agents in this mode. Existing task results remain useful for UI review, but live agent behavior requires a separate isolated execution test.
- The preview marker prevents an ordinary source launch from accidentally opening copied data with live agents. Always use `pnpm dev:preview` for these directories. Do not remove the marker to enable agents. The guard is in this source version; do not point an older installed `minu-channels` binary at copied preview data.

Each database snapshot is consistent on its own. The two databases and attachment files are copied sequentially while production continues changing, so this is not an atomic recovery backup. Very recent metadata or an attachment still being written may be absent or temporarily inconsistent. Refresh the preview if that matters. Continue taking complete stopped-data backups for production upgrades and recovery.

## Implementation

`scripts/snapshot-dev-data.mjs` creates the copy and its `preview.json` marker. `packages/control/src/review-cli.ts` starts the existing source/Vite flow in preview mode. `packages/control/src/local.ts` enforces the copied-data guard and excludes all executable adapters. The application shell displays the development banner. These changes add no database migration or release-version bump.
