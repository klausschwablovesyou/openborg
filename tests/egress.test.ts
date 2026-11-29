import assert from 'node:assert/strict'
import { test } from 'node:test'
import { destination, egressHosts, publicAddress } from '../apps/runtime-manager/egress.ts'

test('the egress proxy rejects metadata, private networks and mapped IPv4', () => {
  for (const address of [
    '0.0.0.0', '127.0.0.1', '10.80.0.1', '100.64.0.1', '169.254.169.254', '172.17.0.1', '192.168.1.1', '198.18.0.2', '224.0.0.1',
    '::1', 'fe80::1', 'fd00::1', '::ffff:169.254.169.254', '64:ff9b::a00:1', '2002:a00:1::',
  ]) assert.equal(publicAddress(address), false, address)
  assert.equal(publicAddress('1.1.1.1'), true)
  assert.equal(publicAddress('2606:4700:4700::1111'), true)
})

test('an exact hostname allowlist applies before DNS and still excludes private results', async () => {
  const hosts = egressHosts(' Example.com., assets.example.com ')
  const resolved: string[] = []
  const resolve = async (host: string) => {
    resolved.push(host)
    return [{ address: '93.184.216.34', family: 4 }]
  }
  assert.equal((await destination('https://EXAMPLE.com./', 'https:', hosts, resolve)).address, '93.184.216.34')
  await assert.rejects(destination('http://unlisted.example.com/', 'http:', hosts, resolve), /outside the host allowlist/)
  await assert.rejects(destination('http://example.com.invalid/', 'http:', hosts, resolve), /outside the host allowlist/)
  await assert.rejects(destination('https://example.com:8443/', 'https:', hosts, resolve), /Unsupported/)
  assert.deepEqual(resolved, ['example.com'])

  const mixed = async () => [{ address: '93.184.216.34', family: 4 }, { address: '::ffff:10.1.2.3', family: 6 }]
  await assert.rejects(destination('http://example.com/', 'http:', hosts, mixed), /Private destinations/)
  assert.throws(() => egressHosts('example.com,*.example.org'), /exact hostnames/)
})
