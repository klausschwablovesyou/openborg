import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cloudConnection, cloudRead } from '../apps/control/cloud.ts'
import { openbaoConfigured, openbaoReference, resolveOpenBao } from '../apps/control/openbao.ts'

const reference = openbaoReference.parse({ path: 'openborg/cloudflare', field: 'token' })
const signal = AbortSignal.timeout(5000)

test('OpenBao references allow only KV path segments and never accept a caller-supplied endpoint', () => {
  for (const path of ['../sys', 'openborg//key', '/openborg/key', 'foo?query=arg', '%2e%2e/sys']) {
    assert.equal(openbaoReference.safeParse({ path, field: 'token' }).success, false, path)
  }
  assert.equal(openbaoReference.safeParse({ mount: '../sys', path: 'key', field: 'token' }).success, false)
  assert.equal(openbaoReference.parse({ path: 'key', field: 'token' }).mount, 'secret')
  assert.equal(cloudConnection.safeParse({ resources: ['1234'], token: 'example-inline-token', openbao: reference }).success, false)
})

test('OpenBao brokers only the permitted resource and returns only the named field', async () => {
  const old = { addr: process.env.OPENBAO_ADDR, token: process.env.OPENBAO_TOKEN }
  process.env.OPENBAO_ADDR = 'https://bao.example'
  process.env.OPENBAO_TOKEN = 'openbao-test-service-token'
  const zone = '1234567890abcdef1234567890abcdef'
  const credential = 'provider-test-read-token'
  const config = cloudConnection.parse({ resources: [zone], openbao: reference })
  const send: typeof fetch = async (input, options) => {
    assert.equal(options?.redirect, 'error')
    const url = String(input)
    if (url.startsWith('https://bao.example/')) {
      assert.equal(url, 'https://bao.example/v1/secret/data/openborg/cloudflare')
      assert.equal(new Headers(options?.headers).get('x-vault-token'), 'openbao-test-service-token')
      return Response.json({ data: { data: { token: credential, other: 'other-field' } } })
    }
    assert.equal(url, 'https://api.cloudflare.com/client/v4/zones/' + zone)
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + credential)
    assert.equal(new Headers(options?.headers).has('x-vault-token'), false)
    return Response.json({ success: true, result: { id: zone, name: 'example.test', status: 'active', paused: false, type: 'full' } })
  }
  try {
    assert.ok(openbaoConfigured())
    const result = await cloudRead('cloudflare', config, zone, 'zone', signal, send)
    assert.equal(JSON.parse(result).status, 'active')
    assert.doesNotMatch(result, /test-service-token|provider-test-read-token|other-field/)
    await assert.rejects(cloudRead('cloudflare', config, '00000000000000000000000000000000', 'zone', signal, () => {
      throw Error('Request escaped the grant')
    }), /outside the connection grant/)
    await assert.rejects(resolveOpenBao({ ...reference, field: 'missing' }, signal, send), /referenced field/)
    process.env.OPENBAO_ADDR = 'http://bao.example'
    assert.equal(openbaoConfigured(), false)
    await assert.rejects(resolveOpenBao(reference, signal, send), /OPENBAO_ADDR/)
  } finally {
    if (old.addr === undefined) delete process.env.OPENBAO_ADDR
    else process.env.OPENBAO_ADDR = old.addr
    if (old.token === undefined) delete process.env.OPENBAO_TOKEN
    else process.env.OPENBAO_TOKEN = old.token
  }
})
