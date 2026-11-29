#!/usr/bin/env bash
set -euo pipefail

# This test rebuilds the disposable deployment on a GitHub-hosted runner.
[[ "${GITHUB_ACTIONS:-}" == true && "${OPENBORG_TEST_RUNNER:-}" == github-hosted && -n "${RUNNER_TEMP:-}" ]] || exit 2
docker compose stop api dispatcher runtime
before=$(docker compose exec -T db psql -U openborg -d openborg -tAc 'SELECT count(*) FROM runs')
backup="$RUNNER_TEMP/openborg-backup"
bin/openborg backup "$backup"
[[ -f "$backup/database.dump" ]]
find "$backup" -name 'openborg-workspace-*.tar.gz' | grep -q .
docker ps -aq --filter label=org.openborg.agent | xargs -r docker rm
docker volume ls --format '{{.Name}}' | grep -E '^openborg-(home|workspace)-[0-9a-f-]{36}$' | xargs -r docker volume rm
docker compose -f docker-compose.yml -f tests/compose.yml down -v
docker compose up -d --wait db
bin/openborg restore "$backup"
after=$(docker compose exec -T db psql -U openborg -d openborg -tAc 'SELECT count(*) FROM runs')
[[ "$before" == "$after" && "$after" -gt 0 ]]
found=false
for file in "$backup"/openborg-workspace-*.tar.gz; do
  volume=$(basename "$file" .tar.gz)
  if docker run --rm --network none --read-only --entrypoint cat --mount "type=volume,src=$volume,dst=/volume,readonly" postgres:18-alpine /volume/report.txt 2>/dev/null | grep -q 'OpenBorg Fixture'; then
    found=true
    break
  fi
done
[[ "$found" == true ]]
