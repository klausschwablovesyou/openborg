import assert from 'node:assert/strict'
import { ownerClient, waitFor } from './owner-client.mjs'

const [agent, expected] = process.argv.slice(2)
assert.match(agent, /^[0-9a-f-]{36}$/)
assert.match(expected, /^Browser profile [0-9a-f-]{36}$/)
const origin = process.env.OPENBORG_ORIGIN ?? 'http://localhost:4080'
const { login, request } = ownerClient(origin)
await login()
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
