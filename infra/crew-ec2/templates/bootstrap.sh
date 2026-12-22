#!/usr/bin/env bash
set -euo pipefail
umask 077
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends util-linux e2fsprogs
id crew >/dev/null 2>&1 || useradd --system --user-group --home-dir /srv/minucrew/home --shell /bin/bash crew
IFS=: read -r crew_name crew_password crew_uid crew_gid crew_gecos crew_home crew_shell <<< "$(getent passwd crew)"
[[ "$crew_uid" != 0 && "$crew_gid" != 0 && "$crew_home" == /srv/minucrew/home && "$(id -gn crew)" == crew ]] || { echo 'Existing crew account conflicts with the expected service identity' >&2; exit 1; }
install -d -o root -g root -m 0755 /etc/minucrew /usr/local/lib/minucrew
# No user-owned directories may be created below the unmounted mountpoint.
[[ ! -L /srv/minucrew ]] || { echo 'Crew mountpoint must not be a symlink' >&2; exit 1; }
if findmnt -rn -M /srv/minucrew -o TARGET >/dev/null; then
  echo 'Existing Crew mount found; bootstrap refuses to overwrite its configuration' >&2
  exit 1
else
  [[ $? == 1 ]] || exit 1
fi
install -d -o root -g root -m 0755 /srv/minucrew
contents=$(find /srv/minucrew -mindepth 1 -maxdepth 1 -print -quit)
[[ -z "$contents" ]] || { echo 'Crew mountpoint is not empty' >&2; exit 1; }
if [[ -e /etc/minucrew/volume-id ]]; then
  [[ "$(cat /etc/minucrew/volume-id)" == '@@VOLUME_ID@@' ]] || { echo 'Existing configured volume differs; inspect retained state first' >&2; exit 1; }
fi
printf '%s\n' '@@VOLUME_ID@@' > /etc/minucrew/volume-id
chmod 0644 /etc/minucrew/volume-id
cat > /usr/local/lib/minucrew/prepare-data.sh <<'CREW_UTILITY_EOF'
@@PREPARE_DATA@@
CREW_UTILITY_EOF
chmod 0755 /usr/local/lib/minucrew/prepare-data.sh
# The explicitly selected Canonical image must already include SSM Agent.
# Enable its installed unit; never download an unreviewed replacement here.
if systemctl cat amazon-ssm-agent.service >/dev/null 2>&1; then
  systemctl enable --now amazon-ssm-agent.service
elif systemctl cat snap.amazon-ssm-agent.amazon-ssm-agent.service >/dev/null 2>&1; then
  systemctl enable --now snap.amazon-ssm-agent.amazon-ssm-agent.service
else
  echo 'Selected AMI has no supported installed SSM Agent; host is not accepted' >&2
  exit 1
fi
echo 'Crew foundation prepared. No disk formatted or mounted; no application or listeners installed.'
