import assert from 'node:assert/strict'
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
