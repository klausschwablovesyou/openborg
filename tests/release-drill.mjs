import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { ownerClient, waitFor } from './owner-client.mjs'

const [mode, statePath] = process.argv.slice(2)
assert.ok(['seed', 'verify'].includes(mode) && statePath)
const origin = 'http://localhost:4080'
const { login, request } = ownerClient(origin)
await login()
const state = mode === 'seed'
  ? { agent: (await request('/api/agents', { name: 'Upgrade rehearsal' }, 201)).id }
  : JSON.parse(readFileSync(statePath, 'utf8'))
const base = '/api/agents/' + state.agent
if (mode === 'verify') {
  const { credentials } = await request('/api/vault')
  assert.equal(credentials.find(item => item.id === state.credential)?.name, 'Upgrade rehearsal fixture')
  const history = await request(base + '/runs')
  assert.ok(history.some(run => run.id === state.initialTask && run.status === 'completed'))
}
await request(base + '/computer', { action: 'start' })
await waitFor(async () => (await request(base + '/computer')).status === 'running', 'agent desktop')
async function run(prompt) {
  const { id } = await request(base + '/runs', { prompt }, 201)
  const result = await waitFor(async () => (await request(base + '/runs'))
    .find(item => item.id === id && !['queued', 'running'].includes(item.status)), 'task result')
  assert.equal(result.status, 'completed', JSON.stringify(result))
  return result
}
if (mode === 'seed') {
  state.credential = (await request('/api/vault', { kind: 'secure_note', name: 'Upgrade rehearsal fixture', value: 'fixture note' }, 201)).id
  state.initialTask = (await run('Read openborg.test and save a report.')).id
}
assert.ok((await request(base + '/files')).files.includes('report.txt'))
const profile = (await run('Report the browser profile ID.')).output
assert.match(profile, /^Browser profile [0-9a-f-]{36}$/)
if (mode === 'seed') {
  state.profile = profile
  writeFileSync(statePath, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
} else {
  assert.equal(profile, state.profile)
}
await request(base + '/computer', { action: 'stop' })
console.log(mode === 'seed' ? 'Seeded the previous release' : 'Verified the original task, encrypted record, file, and browser session')
