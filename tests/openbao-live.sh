#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d /tmp/openborg-bao.XXXXXX)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker stop "$container" >/dev/null || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
chmod 755 "$work"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=IP:127.0.0.1 -out "$work/cert.pem" -keyout "$work/key.pem" >/dev/null 2>&1
chmod 644 "$work/key.pem"
cat > "$work/bao.hcl" <<'HCL'
disable_mlock = true
storage "inmem" {}
listener "tcp" {
  address = "0.0.0.0:8200"
  tls_cert_file = "/test/cert.pem"
  tls_key_file = "/test/key.pem"
}
HCL
image=ghcr.io/openbao/openbao:2.7.3@sha256:ba4b133eb9586630024e71a617e66f37f29cc3534cdd46a6233e098ceded8dc9
container=$(docker run -d --rm -p 127.0.0.1::8200 --entrypoint bao \
  --mount "type=bind,src=$work,dst=/test,readonly" "$image" server -config=/test/bao.hcl)
address=$(docker port "$container" 8200/tcp)
if ! OPENBAO_ADDR="https://$address" NODE_EXTRA_CA_CERTS="$work/cert.pem" node tests/openbao-live.mjs; then
  docker logs "$container"
  exit 1
fi
