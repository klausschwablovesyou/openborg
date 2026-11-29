#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl git openssl
install -m 0755 -d /etc/apt/keyrings
curl --fail --silent --show-error https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
# shellcheck source=/dev/null
. /etc/os-release
cat > /etc/apt/sources.list.d/docker.sources <<DOCKER
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
DOCKER
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

install -m 0750 -d /opt/openborg
cd /opt/openborg
if [[ ! -d .git ]]; then
  git init -q
  git remote add origin https://github.com/ktamas77/openborg.git
fi
git fetch --depth=1 origin "$OPENBORG_REF"
git checkout --detach -q FETCH_HEAD
if [[ ! -f .env ]]; then
  (umask 077; set -C; {
    printf 'OPENBORG_PASSWORD=%s\n' "$(openssl rand -hex 18)"
    printf 'RUNTIME_OWNER_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'RUNTIME_RUN_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
    printf 'OPENBORG_VAULT_KEY=%s\n' "$(openssl rand -hex 32)"
    printf 'OPENBORG_DOMAIN=%s\nOPENBORG_ORIGIN=https://%s\n' "$OPENBORG_DOMAIN" "$OPENBORG_DOMAIN"
    printf 'ANTHROPIC_API_KEY=\nOPENAI_API_KEY=\nXAI_API_KEY=\nGEMINI_API_KEY=\nOPENROUTER_API_KEY=\n'
  } > .env)
fi
docker compose -f docker-compose.yml -f infrastructure/deployment/compose.tls.yml up --build -d --wait
