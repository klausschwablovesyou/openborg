import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { ownerClient, waitFor } from './owner-client.mjs'

const origin = process.env.OPENBORG_ORIGIN
assert.equal(new URL(origin).protocol, 'https:')
await waitFor(() => fetch(origin + '/health', { signal: AbortSignal.timeout(2000) })
  .then(result => result.ok).catch(() => false), 'HTTPS ingress', 15000)
const { request, response } = ownerClient(origin)
const login = await response('/api/login', { password: process.env.OPENBORG_PASSWORD })
const session = login.headers.get('set-cookie')
assert.ok(session?.includes('; Secure') && session.includes('; HttpOnly') && session.includes('; SameSite=Strict'),
  'HTTPS sessions should carry the Secure, HttpOnly, and SameSite flags')
const cookie = session.split(';')[0]

const agent = await request('/api/agents', { name: 'HTTPS ingress rehearsal' }, 201)
const base = '/api/agents/' + agent.id
const desktop = new URL('/ws/agents/' + agent.id + '/watch', origin)
desktop.protocol = 'wss:'

function watch(headers) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(desktop, { headers, handshakeTimeout: 5000 })
    const timer = setTimeout(() => socket.terminate(), 10000)
    socket.once('message', frame => {
      resolve(frame.toString().trim())
      socket.close()
    })
    socket.once('error', reject)
    socket.once('close', () => {
      clearTimeout(timer)
      reject(new Error('Desktop connection closed before sending its first frame'))
    })
  })
}

await request(base + '/computer', { action: 'start' })
try {
  await waitFor(async () => (await request(base + '/computer')).status === 'running', 'desktop behind HTTPS ingress')
  await assert.rejects(watch({ origin }), /403/)
  await assert.rejects(watch({ origin: 'https://foreign.invalid', cookie }), /403/)
  assert.match(await watch({ origin, cookie }), /^RFB 003\./)
  console.log('Verified HTTPS and an authenticated desktop stream through the deployment proxy')
} finally {
  await request(base + '/computer', { action: 'stop' })
}
