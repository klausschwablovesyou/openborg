import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cloudConnection, cloudRead } from '../apps/control/cloud.ts'

const token = 'test-cloud-token-not-a-secret'
const signal = AbortSignal.timeout(5000)

test('DigitalOcean metrics use only allowed Droplets and a one-hour window', async () => {
  const config = cloudConnection.parse({ token, resources: ['1234'] })
  const send: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.digitalocean.com')
    assert.equal(url.pathname, '/v2/monitoring/metrics/droplet/cpu')
    assert.equal(url.searchParams.get('host_id'), '1234')
    assert.equal(Number(url.searchParams.get('end')) - Number(url.searchParams.get('start')), 3600)
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token)
    assert.equal(options?.redirect, 'error')
    return Response.json({ status: 'success', data: { result: [
      { metric: { mode: 'idle', secret: token }, values: [[123, '10.2']] },
    ] } })
  }
  const result = await cloudRead('digitalocean', config, '1234', 'cpu', signal, send)
  assert.equal(JSON.parse(result).series[0].mode, 'idle')
  assert.ok(!result.includes(token))
  const noFetch: typeof fetch = () => { throw new Error('Unexpected provider request') }
  await assert.rejects(cloudRead('digitalocean', config, '5123', 'cpu', signal, noFetch), /outside/)
  await assert.rejects(cloudRead('digitalocean', config, '1234', 'delete', signal, noFetch), /outside/)
})

test('Cloudflare resolves the configured token through Doppler and projects the granted zone', async () => {
  const zone = '1234567890abcdef1234567890abcdef'
  const config = cloudConnection.parse({ resources: [zone], doppler: { token: 'dp.st.test-doppler-secret', project: 'borg', config: 'prod', secret: 'ZONE_TOKEN' } })
  const send: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    if (url.hostname === 'api.doppler.com') return Response.json({ name: 'ZONE_TOKEN', value: { computed: token } })
    assert.equal(url.href, 'https://api.cloudflare.com/client/v4/zones/' + zone)
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token)
    return Response.json({ success: true, result: { id: zone, name: 'example.test', status: 'active', paused: false, type: 'full', withheld: token } })
  }
  const result = await cloudRead('cloudflare', config, zone, 'zone', signal, send)
  assert.equal(JSON.parse(result).status, 'active')
  assert.ok(!result.includes(token))
})

test('New Relic sends a fixed read query to the configured region', async () => {
  const config = cloudConnection.parse({ token, resources: ['1234'], region: 'EU' })
  const response = await cloudRead('new_relic', config, '1234', 'transactions', signal, async (input, options) => {
    assert.equal(String(input), 'https://api.eu.newrelic.com/graphql')
    assert.equal(new Headers(options?.headers).get('api-key'), token)
    const payload = JSON.parse(String(options?.body))
    assert.equal(payload.variables.id, 1234)
    assert.match(payload.query, /^query Health.*SINCE 1 HOUR AGO/)
    return Response.json({ data: { actor: { account: { nrql: { results: [{ transactions: 8, errorPercent: 2, averageDurationSeconds: 0.4 }] } } } } })
  })
  assert.equal(JSON.parse(response).results[0].transactions, 8)
})
