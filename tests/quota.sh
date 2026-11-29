#!/usr/bin/env bash
set -euo pipefail
[[ "$EUID" == 0 ]] || { echo 'Run this test on a disposable Linux runner as root.' >&2; exit 1; }
fail() { printf '%s\n' "$*" >&2; exit 1; }
root=$(mktemp -d /tmp/openborg-quota.XXXXXX)
chmod 755 "$root"
mkdir "$root/mount"
cleanup() {
  if mountpoint -q "$root/mount"; then umount "$root/mount"; fi
  rm -rf -- "$root"
}
trap cleanup EXIT
truncate -s 512M "$root/volume"
mkfs.xfs -fq "$root/volume"
mount -o loop,prjquota "$root/volume" "$root/mount"
home="$root/mount/home"
workspace="$root/mount/workspace"
other="$root/mount/other"
mkdir "$home" "$workspace" "$other"
chown 65534:65534 "$home" "$workspace" "$other"
guest() { setpriv --reuid=65534 --regid=65534 --clear-groups "$@"; }
# Test the same helper the CLI uses, including existing browser data and inherited limits.
. infrastructure/deployment/quota.sh
guest fallocate -l 12M "$home/profile"
apply_project_quota "$home" "$workspace" 455001 32768 100
guest fallocate -l 12M "$workspace/notes"
if guest fallocate -l 12M "$workspace/too-big"; then fail 'Combined volume quota was not enforced'; fi
guest fallocate -l 12M "$other/independent"
if (apply_project_quota "$other" "$other" 455001 32768 100); then fail 'Reused a project assigned to a different agent'; fi
apply_project_quota "$home" "$workspace" 455001 32768 100
[[ $(stat -c %s "$home/profile") == 12582912 ]] || fail 'Existing profile was not retained'
guest bash -c 'for ((i=0; i<75; i++)); do : > "$1/item-$i"; done' bash "$home"
if guest bash -e -c 'for ((i=0; i<30; i++)); do : > "$1/item-$i"; done' bash "$workspace"; then
  fail 'Combined inode quota was not enforced'
fi
