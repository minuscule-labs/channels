#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$EUID" == 0 ]] || { echo 'Run the reviewed installer as root' >&2; exit 1; }
bundle=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
exec 9>/run/minucrew-install.lock
flock -n 9 || { echo 'Another Crew installation is active' >&2; exit 1; }
exec '@@NODE_PATH@@' "$bundle/installer.mjs" --bundle "$bundle" "$@"
