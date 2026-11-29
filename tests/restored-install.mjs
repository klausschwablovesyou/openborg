import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

const [agent, expected] = process.argv.slice(2)
assert.match(agent, /^[0-9a-f-]{36}$/)
assert.match(expected, /^Browser profile [0-9a-f-]{36}$/)
const origin = process.env.OPENBORG_ORIGIN ?? 'http://localhost:4080'
let cookie
async function request(path, body, status = 200) {
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(35000),
  })
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
  assert.equal(response.status, status, await response.clone().text())
  return response.json()
}
async function waitFor(check, label) {
  const timeout = Date.now() + 90000
  while (Date.now() < timeout) {
    const result = await check()
    if (result) return result
    await sleep(600)
  }
  throw new Error('Timed out waiting for ' + label)
}

await request('/api/login', { password: process.env.OPENBORG_PASSWORD })
const { credentials } = await request('/api/vault')
const sheet = credentials.find(record => record.name === 'Scheduled report spreadsheet')
assert.ok(sheet)
assert.deepEqual(await request('/api/vault/' + sheet.id + '/test', {}), { ready: true }, 'The restored vault key opens the original OAuth credential')
const base = '/api/agents/' + agent
await request(base + '/computer', { action: 'start' })
await waitFor(async () => (await request(base + '/computer')).status === 'running', 'restored desktop')
const { files } = await request(base + '/files')
assert.ok(files.includes('report.txt'))
const { id } = await request(base + '/runs', { prompt: 'Report the browser profile ID.' }, 201)
const result = await waitFor(async () => (await request(base + '/runs'))
  .find(run => run.id === id && !['queued', 'running'].includes(run.status)), 'restored browser task')
assert.equal(result.status, 'completed', JSON.stringify(result))
assert.equal(result.output, expected)
await request(base + '/computer', { action: 'stop' })
console.log('Restored vault credential, file, and named agent browser session through the normal UI API')
