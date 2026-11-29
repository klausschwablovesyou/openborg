'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { packageConfig } = require('./package.cjs')

test('preview packaging keeps ad-hoc macOS signing', () => {
  assert.deepEqual(packageConfig('darwin', false, {}), { mac: { identity: '-', notarize: false } })
  assert.deepEqual(packageConfig('win32', false, {}), {})
})

test('signed release packaging fails closed when credentials are absent', () => {
  assert.throws(() => packageConfig('darwin', true, { CSC_LINK: 'local' }), /APPLE_API_KEY/)
  assert.throws(() => packageConfig('win32', true, { AZURE_CLIENT_ID: 'fixture' }), /OPENBORG_WIN_CERTIFICATE_PROFILE/)
  assert.deepEqual(packageConfig('darwin', true, {
    CSC_LINK: 'fixture', CSC_KEY_PASSWORD: 'fixture', APPLE_API_KEY: 'fixture', APPLE_API_KEY_ID: 'fixture', APPLE_API_ISSUER: 'fixture',
  }), { forceCodeSigning: true, mac: { notarize: true }, dmg: { sign: true } })
  const passwordSettings = {
    CSC_LINK: 'fixture', CSC_KEY_PASSWORD: 'fixture', APPLE_ID: 'fixture', APPLE_APP_SPECIFIC_PASSWORD: 'fixture',
  }
  assert.throws(() => packageConfig('darwin', true, passwordSettings), /APPLE_TEAM_ID/)
  assert.deepEqual(packageConfig('darwin', true, { ...passwordSettings, APPLE_TEAM_ID: 'fixture' }),
    { forceCodeSigning: true, mac: { notarize: true }, dmg: { sign: true } })
})
