import assert from 'node:assert/strict'
import { cloudConnection, cloudRead } from '../apps/control/cloud.ts'
import { openbaoReference, resolveOpenBao } from '../apps/control/openbao.ts'
import { waitFor } from './owner-client.mjs'

const origin = process.env.OPENBAO_ADDR
assert.match(origin ?? '', /^https:\/\/127\.0\.0\.1:\d+$/)
const signal = AbortSignal.timeout(25000)
await waitFor(async () => {
  try { return (await fetch(origin + '/v1/sys/health', { signal })).status === 501 } catch { return false }
}, 'disposable TLS OpenBao server', 20000)

async function call(path, body, token) {
  const response = await fetch(origin + '/v1/' + path, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'content-type': 'application/json', ...(token && { 'x-vault-token': token }) },
    body: JSON.stringify(body),
  })
  assert.ok(response.ok, path + ' returned HTTP ' + response.status)
  return response.status === 204 ? undefined : response.json()
}
const initialized = await call('sys/init', { secret_shares: 1, secret_threshold: 1 })
await call('sys/unseal', { key: initialized.keys_base64[0] })
const root = initialized.root_token
await call('sys/mounts/secret', { type: 'kv', options: { version: '2' } }, root)
const secretPath = 'secret/data/release/cloudflare'
const siblingPath = 'secret/data/release/other'
await call(secretPath, { data: { token: 'provider-original-token', private_note: 'must-not-escape' } }, root)
await call(siblingPath, { data: { token: 'ungranted-token' } }, root)
await call('sys/policies/acl/openborg', { policy: 'path "' + secretPath + '" { capabilities = ["read"] }' }, root)
const issued = await call('auth/token/create', { policies: ['openborg'], ttl: '2m', no_default_policy: true }, root)
process.env.OPENBAO_TOKEN = issued.auth.client_token

const zone = '1234567890abcdef1234567890abcdef'
const reference = openbaoReference.parse({ path: 'release/cloudflare', field: 'token' })
const connection = cloudConnection.parse({ resources: [zone], openbao: reference })
let expected = 'provider-original-token'
const fakeProvider = (url, options) => {
  if (String(url).startsWith(origin + '/')) return fetch(url, options)
  assert.equal(String(url), 'https://api.cloudflare.com/client/v4/zones/' + zone)
  assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + expected)
  return Response.json({ success: true, result: { id: zone, name: 'example.test', status: 'active', paused: false, type: 'full' } })
}

const original = await cloudRead('cloudflare', connection, zone, 'zone', signal, fakeProvider)
assert.equal(JSON.parse(original).status, 'active')
assert.doesNotMatch(original, /must-not-escape|provider-original-token/)
await assert.rejects(resolveOpenBao({ ...reference, path: 'release/other' }, signal), /HTTP 403/)
await call(secretPath, { data: { token: 'provider-rotated-token' } }, root)
expected = 'provider-rotated-token'
assert.equal(JSON.parse(await cloudRead('cloudflare', connection, zone, 'zone', signal, fakeProvider)).status, 'active')
console.log('Verified scoped KV reads, denied paths, and secret rotation against a real OpenBao server over TLS')
