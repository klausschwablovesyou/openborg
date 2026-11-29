import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const [mode, statePath] = process.argv.slice(2)
assert.ok(['seed', 'verify'].includes(mode) && statePath)
const origin = 'http://localhost:4080'
let cookie
async function request(path, body, status = 200) {
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { origin, ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(35000),
  })
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
  assert.equal(response.status, status, await response.clone().text())
  return response.json()
}
async function waitFor(check, label) {
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await sleep(600)
  }
  throw new Error('Timed out waiting for ' + label)
}

await request('/api/login', { password: process.env.OPENBORG_PASSWORD })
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
