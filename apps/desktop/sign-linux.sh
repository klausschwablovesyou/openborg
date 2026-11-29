#!/usr/bin/env bash
set -euo pipefail
: "${OPENBORG_LINUX_SIGNING_KEY:?Set a base64-encoded OpenPGP private key}"
: "${OPENBORG_LINUX_FINGERPRINT:?Set the release key fingerprint}"
: "${OPENBORG_LINUX_SIGNING_PASSPHRASE:?Set the release key passphrase}"
export GNUPGHOME
GNUPGHOME=$(mktemp -d)
trap 'rm -rf -- "$GNUPGHOME"' EXIT
printf '%s' "$OPENBORG_LINUX_SIGNING_KEY" | base64 -d | gpg --batch --import
for installer in dist/*.deb; do
  test -f "$installer"
  printf '%s\n' "$OPENBORG_LINUX_SIGNING_PASSPHRASE" |
    gpg --batch --pinentry-mode loopback --passphrase-fd 0 --local-user "$OPENBORG_LINUX_FINGERPRINT"       --armor --detach-sign "$installer"
  gpg --batch --verify "$installer.asc" "$installer"
done
gpg --batch --armor --export "$OPENBORG_LINUX_FINGERPRINT" > dist/OpenBorg-Linux-key.asc
test -s dist/OpenBorg-Linux-key.asc
