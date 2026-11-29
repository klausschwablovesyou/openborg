import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const commit = 'a'.repeat(40)
const env = { ...process.env, OPENBORG_REF: commit }

test('both deployment providers render a valid, credential-free bootstrap pinned to a published commit', () => {
  for (const provider of ['droplet', 'ec2']) {
    const plan = spawnSync('bash', ['bin/openborg', 'deploy', provider, 'agents.example.com', '--dry-run'], { env, encoding: 'utf8' })
    assert.equal(plan.status, 0, plan.stderr)
    assert.match(plan.stdout, /^#!\/usr\/bin\/env bash\nOPENBORG_DOMAIN=agents\.example\.com/m)
    assert.ok(plan.stdout.includes('OPENBORG_REF=' + commit))
    assert.match(plan.stdout, /docker compose .* up --build -d --wait/)
    assert.doesNotMatch(plan.stdout, /ANTHROPIC_API_KEY=\w|OPENAI_API_KEY=\w/)
    assert.equal(spawnSync('bash', ['-n'], { input: plan.stdout }).status, 0)
  }
})

test('deployment refuses command-shaped hosts and floating release references', () => {
  const invalid = spawnSync('bash', ['bin/openborg', 'deploy', 'ec2', 'host.example; id', '--dry-run'], { env })
  assert.equal(invalid.status, 1)
  const floating = spawnSync('bash', ['bin/openborg', 'deploy', 'droplet', 'agents.example.com', '--dry-run'],
    { env: { ...env, OPENBORG_REF: 'main' } })
  assert.equal(floating.status, 1)
})

test('repeat deployment reuses matching cloud servers across provisioning and stopped states', () => {
  const directory = mkdtempSync(join(tmpdir(), 'openborg-cloud-cli-'))
  try {
    writeFileSync(join(directory, 'doctl'), `#!/usr/bin/env bash
set -eu
case "$1 $2 $3" in
  'compute droplet list')
    [[ "$*" == *'--tag-name openborg --format ID,Name,Status,PublicIPv4'* ]]
    name="openborg-$(printf agents.example.com | openssl dgst -sha256 | awk '{print substr($NF,1,12)}')"
    printf '123 %s %s %s\\n' "$name" "$FIXTURE_STATE" "$FIXTURE_IP"
    ;;
  'compute droplet-action power-on')
    [[ "$4 $5" == '123 --wait' ]]
    printf 'power-on\\n' >> "$FIXTURE_LOG"
    ;;
  *) exit 99 ;;
esac
`, { mode: 0o700 })
    writeFileSync(join(directory, 'aws'), `#!/usr/bin/env bash
set -eu
case "$2" in
  describe-instances)
    if [[ "$*" == *'PublicIpAddress'* ]]; then
      [[ "$*" == *'--instance-ids i-fixture'* ]]
      printf '192.0.2.11\\n'
    else
      [[ "$*" == *'Name=tag:Application,Values=OpenBorg'* ]]
      printf 'i-fixture\\t%s\\n' "$FIXTURE_STATE"
    fi
    ;;
  wait|start-instances)
    [[ "$*" == *'--instance-ids i-fixture'* ]]
    if [[ "$2" == wait ]]; then printf '%s\\n' "$3"; else printf '%s\\n' "$2"; fi >> "$FIXTURE_LOG"
    ;;
  *) exit 99 ;;
esac
`, { mode: 0o700 })
    const log = join(directory, 'calls')
    const deploy = (provider: string, state: string, ip = '') => {
      writeFileSync(log, '')
      return spawnSync('bash', ['bin/openborg', 'deploy', provider, 'agents.example.com'], {
        env: { ...env, PATH: directory + ':' + (process.env.PATH ?? '/usr/bin:/bin'),
          FIXTURE_LOG: log, FIXTURE_STATE: state, FIXTURE_IP: ip,
          DO_SSH_KEY: 'test', AWS_REGION: 'test', AWS_SUBNET_ID: 'test', AWS_SECURITY_GROUP_ID: 'test', AWS_KEY_NAME: 'test' },
        encoding: 'utf8',
      })
    }
    const pending = deploy('droplet', 'new')
    assert.equal(pending.status, 1)
    assert.match(pending.stderr, /Existing OpenBorg Droplet 123 is new/)
    assert.equal(readFileSync(log, 'utf8'), '')
    const droplet = deploy('droplet', 'off', '192.0.2.10')
    assert.equal(droplet.status, 0, droplet.stderr)
    assert.match(droplet.stdout, /root@192\.0\.2\.10/)
    assert.equal(readFileSync(log, 'utf8'), 'power-on\n')
    const ec2 = deploy('ec2', 'stopping')
    assert.equal(ec2.status, 0, ec2.stderr)
    assert.match(ec2.stdout, /ubuntu@192\.0\.2\.11/)
    assert.equal(readFileSync(log, 'utf8'), 'instance-stopped\nstart-instances\ninstance-running\n')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('local setup creates one private configuration and preserves it on repeat install', () => {
  const directory = mkdtempSync(join(tmpdir(), 'openborg-install-'))
  const script = join(process.cwd(), 'infrastructure/deployment/local-env.sh')
  try {
    const initialize = () => spawnSync('bash', ['-ec', 'source "$1"; initialize_local_env', 'openborg', script], {
      cwd: directory, encoding: 'utf8',
    })
    assert.equal(initialize().status, 0)
    const config = join(directory, '.env')
    assert.equal(statSync(config).mode & 0o777, 0o600)
    const first = readFileSync(config, 'utf8')
    assert.match(first, /^OPENBORG_PASSWORD=[0-9a-f]{36}$/m)
    assert.match(first, /^OPENBORG_VAULT_KEY=[0-9a-f]{64}$/m)
    assert.notEqual(/^RUNTIME_OWNER_TOKEN=(.+)$/m.exec(first)?.[1], /^RUNTIME_RUN_TOKEN=(.+)$/m.exec(first)?.[1])
    assert.equal(initialize().status, 0)
    assert.equal(readFileSync(config, 'utf8'), first)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
