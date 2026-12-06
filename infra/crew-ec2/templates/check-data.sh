#!/usr/bin/env bash
set -euo pipefail

crew_readiness_fail() { echo "$1" >&2; return 1; }
crew_readiness_is_block() { [[ -b "$1" ]]; }
crew_wait_for_device() {
  local expected=$1 by_id=$2 attempts=$3 index
  [[ "$expected" =~ ^vol-[a-f0-9]{8,17}$ ]] || return 1
  for ((index=0; index<attempts; index++)); do
    crew_readiness_is_block "$by_id/nvme-Amazon_Elastic_Block_Store_${expected//-/}" && return 0
    sleep 1
  done
  crew_readiness_fail 'Expected EBS device did not become available before the boot timeout'
}
crew_readiness() {
  local config_dir=$1 by_id=$2 data=$3 expected_uid=$4 expected_gid=$5 expected device serial mounted_source mounted_fs mount_options mounts info path owner group mode resolved
  [[ ! -L "$config_dir/volume-id" ]] || { crew_readiness_fail 'Volume configuration must not be a symlink'; return 1; }
  info=$(stat -c '%u:%a' "$config_dir/volume-id") || return 1
  IFS=: read -r owner mode <<< "$info"
  [[ "$owner" == 0 && "$mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 022) == 0 )) || { crew_readiness_fail 'Volume configuration is not root-controlled'; return 1; }
  expected=$(cat "$config_dir/volume-id") || return 1
  [[ "$expected" =~ ^vol-[a-f0-9]{8,17}$ ]] || return 1
  [[ -d "$data" && ! -L "$data" ]] || { crew_readiness_fail 'Persistent mountpoint must be a real directory'; return 1; }
  device=$(readlink -f "$by_id/nvme-Amazon_Elastic_Block_Store_${expected//-/}") || return 1
  crew_readiness_is_block "$device" || { crew_readiness_fail 'Expected EBS block device is absent'; return 1; }
  serial=$(lsblk -dnr -o SERIAL "$device") || return 1
  [[ "${serial//-/}" == "${expected//-/}" ]] || { crew_readiness_fail 'EBS serial mismatch'; return 1; }
  [[ "$(lsblk -nr -o TYPE "$device")" == disk ]] || { crew_readiness_fail 'Unexpected EBS device shape'; return 1; }
  [[ "$(lsblk -dnr -o RO "$device")" == 0 ]] || { crew_readiness_fail 'Data disk is read-only'; return 1; }
  mounted_source=$(findmnt -rn -M "$data" -o SOURCE) || { crew_readiness_fail 'Persistent data is not mounted'; return 1; }
  resolved=$(readlink -f "$mounted_source") || return 1
  [[ "$resolved" == "$device" ]] || { crew_readiness_fail 'Persistent mount source differs from the configured EBS volume'; return 1; }
  mounted_fs=$(findmnt -rn -M "$data" -o FSTYPE) || return 1
  [[ "$mounted_fs" == ext4 ]] || { crew_readiness_fail 'Persistent data must be ext4'; return 1; }
  mount_options=$(findmnt -rn -M "$data" -o OPTIONS) || return 1
  [[ ",$mount_options," == *,rw,* && ",$mount_options," != *,ro,* ]] || { crew_readiness_fail 'Persistent mount must be writable'; return 1; }
  mounts=$(findmnt -rn -S "$device" -o TARGET) || return 1
  [[ "$mounts" == "$data" ]] || { crew_readiness_fail 'Data device has unexpected mounts'; return 1; }
  for path in "$data" "$data/state" "$data/home" "$data/projects" "$data/backups"; do
    [[ -d "$path" && ! -L "$path" ]] || { crew_readiness_fail 'Persistent directories must be real directories'; return 1; }
    resolved=$(readlink -f "$path") || return 1
    [[ "$resolved" == "$path" ]] || { crew_readiness_fail 'Persistent directory identity changed'; return 1; }
    info=$(stat -c '%u:%g:%a' "$path") || return 1
    IFS=: read -r owner group mode <<< "$info"
    [[ "$mode" =~ ^[0-7]{3,4}$ ]] || return 1
    if [[ "$path" == "$data" ]]; then
      [[ "$owner" == 0 ]] && (( (8#$mode & 022) == 0 )) || { crew_readiness_fail 'Mounted root must stay root-controlled'; return 1; }
    else
      [[ "$owner" == "$expected_uid" && "$group" == "$expected_gid" ]] && (( (8#$mode & 077) == 0 && (8#$mode & 0700) == 0700 )) || { crew_readiness_fail 'Persistent ownership/permissions do not match crew; inspect retained identities'; return 1; }
    fi
  done
}

crew_data_main() {
  local mode=${1:-} expected_uid expected_gid expected mounted
  [[ $# == 0 || ( $# == 1 && "$mode" == --mount-existing ) ]] || { crew_readiness_fail 'Only --mount-existing is supported'; return 1; }
  expected_uid=$(id -u crew) || return 1; expected_gid=$(id -g crew) || return 1
  [[ "$expected_uid" != 0 && "$expected_gid" != 0 ]] || return 1
  if [[ "$mode" == --mount-existing ]]; then
    [[ "$EUID" == 0 ]] || { crew_readiness_fail 'Only the root boot unit may mount storage'; return 1; }
    if mounted=$(findmnt -rn -M /srv/minucrew -o SOURCE); then
      : # The read-only readiness check below must verify an existing mount.
    else
      [[ $? == 1 ]] || return 1
      expected=$(cat /etc/minucrew/volume-id) || return 1
      crew_wait_for_device "$expected" /dev/disk/by-id 30 || return 1
      /usr/local/lib/minucrew/prepare-data.sh --mount-existing "$expected" || return 1
    fi
  fi
  crew_readiness /etc/minucrew /dev/disk/by-id /srv/minucrew "$expected_uid" "$expected_gid"
}
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then crew_data_main "$@"; fi
