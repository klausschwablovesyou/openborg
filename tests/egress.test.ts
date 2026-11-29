import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicAddress } from '../apps/runtime-manager/egress.ts'

test('the egress proxy rejects metadata, private networks and mapped IPv4', () => {
  for (const address of [
    '0.0.0.0', '127.0.0.1', '10.80.0.1', '100.64.0.1', '169.254.169.254', '172.17.0.1', '192.168.1.1', '198.18.0.2', '224.0.0.1',
    '::1', 'fe80::1', 'fd00::1', '::ffff:169.254.169.254', '64:ff9b::a00:1', '2002:a00:1::',
  ]) assert.equal(publicAddress(address), false, address)
  assert.equal(publicAddress('1.1.1.1'), true)
  assert.equal(publicAddress('2606:4700:4700::1111'), true)
})
