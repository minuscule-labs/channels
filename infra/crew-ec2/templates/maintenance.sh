#!/usr/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
[[ "$EUID" == 0 ]] || { echo 'Run the reviewed maintenance entrypoint as root' >&2; exit 1; }
exec 9>/run/minucrew-install.lock
/usr/bin/flock -n 9 || { echo 'Another Crew installation or maintenance operation is active' >&2; exit 1; }
exec '@@NODE_PATH@@' /usr/local/lib/minucrew/maintenance.mjs "$@"
