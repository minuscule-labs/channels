#!/usr/bin/env bash
set -euo pipefail

crew_fail() { echo "$1" >&2; return 1; }
crew_is_block() { [[ -b "$1" ]]; }

# The by-id name and NVMe serial must both identify the configured EBS volume.
# This function is sourced in focused tests; production main fixes all paths.
crew_inspect_disk() {
  local expected=$1 by_id=$2 holders_root=$3 device serial types swap mounted holders resolved_swap
  [[ "$expected" =~ ^vol-[a-f0-9]{8,17}$ ]] || { crew_fail 'Invalid EBS identity'; return 1; }
  device=$(readlink -f "$by_id/nvme-Amazon_Elastic_Block_Store_${expected//-/}") || return 1
  crew_is_block "$device" || { crew_fail 'Expected EBS block device is absent'; return 1; }
  serial=$(lsblk -dnr -o SERIAL "$device") || return 1
  [[ "${serial//-/}" == "${expected//-/}" ]] || { crew_fail 'EBS serial mismatch'; return 1; }
  types=$(lsblk -nr -o TYPE "$device") || return 1
  [[ "$types" == disk ]] || { crew_fail 'Partitions or mapped child devices exist'; return 1; }
  [[ "$(blockdev --getro "$device")" == 0 ]] || { crew_fail 'Read-only device'; return 1; }
  [[ -d "$holders_root/$(basename "$device")/holders" ]] || { crew_fail 'Cannot inspect device holders'; return 1; }
  holders=$(find "$holders_root/$(basename "$device")/holders" -mindepth 1 -maxdepth 1 -print -quit) || return 1
  [[ -z "$holders" ]] || { crew_fail 'Device has active holders'; return 1; }
  if mounted=$(findmnt -rn -S "$device" -o TARGET); then
    crew_fail 'Device is already mounted'; return 1
  else
    [[ $? == 1 ]] || { crew_fail 'Cannot inspect device mounts'; return 1; }
  fi
  swap=$(swapon --show=NAME --noheadings --raw) || return 1
  while IFS= read -r mounted; do
    [[ -z "$mounted" ]] && continue
    resolved_swap=$(readlink -f "$mounted") || return 1
    [[ "$resolved_swap" != "$device" ]] || { crew_fail 'Device is active swap'; return 1; }
  done <<< "$swap"
  printf '%s\n' "$device"
}

crew_verify_mount() {
  local device=$1 target=$2 actual
  mountpoint -q "$target" || { crew_fail 'Crew data is not mounted'; return 1; }
  actual=$(findmnt -rn -T "$target" -o SOURCE) || return 1
  [[ "$(readlink -f "$actual")" == "$device" ]] || { crew_fail 'Mounted source differs from expected EBS device'; return 1; }
  [[ "$(findmnt -rn -T "$target" -o FSTYPE)" == ext4 ]] || { crew_fail 'Expected ext4 mount'; return 1; }
}

crew_prepare_data() {
  local mode=$1 expected=$2 by_id=$3 target=$4 holders_root=$5 device signatures contents mounted
  case "$mode" in --check|--initialize-new-volume|--mount-existing) ;; *) crew_fail 'Choose --check, --initialize-new-volume or --mount-existing'; return 1 ;; esac
  device=$(crew_inspect_disk "$expected" "$by_id" "$holders_root") || return 1
  if mounted=$(findmnt -rn -M "$target" -o TARGET); then
    crew_fail 'Mountpoint is already mounted'; return 1
  else
    [[ $? == 1 ]] || { crew_fail 'Cannot inspect mountpoint'; return 1; }
  fi
  [[ -d "$target" && ! -L "$target" ]] || { crew_fail 'Expected an existing real empty mountpoint'; return 1; }
  contents=$(find "$target" -mindepth 1 -maxdepth 1 -print -quit) || return 1
  [[ -z "$contents" ]] || { crew_fail 'Mountpoint contains root-filesystem data'; return 1; }
  signatures=$(wipefs --noheadings --output TYPE "$device") || return 1
  if [[ "$mode" == --check ]]; then
    echo 'EBS identity and inactivity checks passed; no mutation performed. Inspect signatures before choosing an operation.'
    return 0
  fi
  if [[ "$mode" == --initialize-new-volume ]]; then
    [[ -z "$signatures" ]] || { crew_fail 'Disk signature exists; never formatting it'; return 1; }
    # No signatures is not proof of empty sectors. This explicit operation is
    # only for a newly provisioned volume the operator has positively identified.
    mkfs.ext4 -L minucrew-data "$device" || return 1
  else
    [[ "$signatures" == ext4 && "$(blkid -p -s TYPE -o value "$device")" == ext4 ]] || { crew_fail 'Expected only an existing ext4 filesystem'; return 1; }
  fi
  mount -t ext4 -o nodev,nosuid "$device" "$target" || return 1
  crew_verify_mount "$device" "$target" || return 1
  if [[ "$mode" == --initialize-new-volume ]]; then
    install -d -o crew -g crew -m 0700 "$target/state" "$target/home" "$target/projects" "$target/backups" || return 1
  fi
  echo 'Crew EBS data mount verified. No application started and no existing data ownership changed.'
}

crew_main() {
  [[ "$EUID" == 0 ]] || { crew_fail 'Run this utility as root through the operator session'; return 1; }
  [[ $# == 2 ]] || { crew_fail 'Supply exactly an operation and the configured volume ID'; return 1; }
  local expected
  expected=$(cat /etc/minucrew/volume-id) || return 1
  [[ "$2" == "$expected" ]] || { crew_fail 'Requested and configured volume identities differ'; return 1; }
  exec 9>/run/minucrew-data.lock
  flock -n 9 || { crew_fail 'Another Crew data operation is active'; return 1; }
  crew_prepare_data "$1" "$expected" /dev/disk/by-id /srv/minucrew /sys/class/block
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then crew_main "$@"; fi
