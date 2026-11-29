import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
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
