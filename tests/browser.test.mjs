import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'

const origin = process.env.OPENBORG_ORIGIN ?? 'http://localhost:4080'
const ownerPassword = process.env.OPENBORG_PASSWORD

test('the owner can use passkeys, isolated computers, and desktop takeover from a phone', { timeout: 180000 }, async t => {
  assert.ok(ownerPassword, 'Set OPENBORG_PASSWORD to run the browser test')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await page.goto(origin)

  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true,
    },
  })
  await page.getByLabel('Owner password').fill(ownerPassword)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Passkeys', exact: true }).click()
  const keyLabel = 'CI passkey ' + Date.now()
  await page.getByLabel('Passkey name').fill(keyLabel)
  await page.getByRole('button', { name: 'Add passkey' }).click()
  await page.getByText(keyLabel, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()

  const credentialRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/passkeys/auth/finish')
  await page.getByRole('button', { name: 'Use a passkey' }).click()
  await page.getByRole('navigation', { name: 'Agents' }).waitFor()
  const replay = await page.request.post(origin + '/api/passkeys/auth/finish', {
    headers: { origin },
    data: (await credentialRequest).postDataJSON(),
  })
  assert.equal(replay.status(), 401, 'Passkey challenges must be single-use')

  await page.getByRole('button', { name: 'Passkeys', exact: true }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByText(keyLabel, { exact: true }).locator('..').getByRole('button', { name: 'Remove' }).click()
  await page.getByText(keyLabel, { exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  await page.getByRole('heading', { name: 'Billing', exact: true }).waitFor()
  await page.getByText('Estimated cost', { exact: true }).first().waitFor()
  const filters = page.getByRole('form', { name: 'Billing filters' })
  await filters.getByLabel('Model', { exact: true }).fill('no-such-model')
  await filters.getByRole('button', { name: 'Apply' }).click()
  await page.getByText('No model calls in this period.').waitFor()
  await page.getByRole('button', { name: 'Close', exact: true }).click()

  await page.getByRole('button', { name: 'Automations', exact: true }).click()
  await page.getByRole('dialog', { name: 'Automations', exact: true }).waitFor()
  await page.getByRole('button', { name: 'New automation' }).waitFor()
  await page.getByRole('button', { name: 'Close', exact: true }).click()

  await page.getByRole('button', { name: 'Desktop app', exact: true }).click()
  const downloads = page.getByRole('dialog', { name: 'Desktop app', exact: true })
  for (const [label, suffix] of [
    ['macOS · Apple Silicon', 'mac-arm64.dmg'], ['macOS · Intel', 'mac-x64.dmg'],
    ['Windows · 64-bit', 'win-x64.exe'], ['Linux · Debian / Ubuntu', 'linux-amd64.deb'],
  ]) {
    const link = downloads.getByRole('link', { name: label })
    await link.waitFor()
    const href = await link.getAttribute('href')
    assert.ok(href.startsWith('https://github.com/ktamas77/openborg/releases/download/') && href.endsWith(suffix))
  }
  await downloads.getByRole('link', { name: 'Checksums' }).waitFor()
  await downloads.getByRole('button', { name: 'Close', exact: true }).click()

  await page.getByRole('button', { name: 'Vault', exact: true }).click()
  const vault = page.getByRole('dialog', { name: 'Vault', exact: true })
  await vault.getByRole('button', { name: 'Add credential' }).click()
  await vault.getByLabel('Credential type').selectOption('google_sheets')
  await vault.getByLabel('Name', { exact: true }).fill('CI Google Sheets')
  await vault.getByLabel('Spreadsheet IDs and ranges').fill('sheet_fixture|Sheet1!A1:D5')
  await vault.getByLabel('OAuth client ID').fill('test-client-id.apps.googleusercontent.com')
  await vault.getByLabel('OAuth client secret').fill('test-client-secret')
  await vault.getByLabel('Refresh token').fill('private-test-refresh-token')
  await vault.getByRole('checkbox', { name: /Allow granted agents/ }).check()
  await vault.getByRole('button', { name: 'Save credential' }).click()
  await vault.getByRole('heading', { name: 'CI Google Sheets' }).waitFor()
  const records = await page.request.get(origin + '/api/vault')
  assert.doesNotMatch(await records.text(), /private-test-refresh-token/)
  await vault.getByRole('button', { name: 'Add credential' }).click()
  await vault.getByLabel('Credential type').selectOption('mcp')
  await vault.getByLabel('Server URL').fill('https://unconfigured.example/mcp')
  assert.equal(await vault.getByRole('button', { name: 'Save credential' }).isEnabled(), false)
  await vault.getByRole('button', { name: 'Inspect tools' }).click()
  await vault.getByRole('alert').filter({ hasText: 'OPENBORG_MCP_ENDPOINTS' }).waitFor()
  await vault.getByRole('button', { name: 'Cancel', exact: true }).click()
  await vault.getByRole('button', { name: 'Add credential' }).click()
  await vault.getByLabel('Credential type').selectOption('cloudflare')
  await vault.getByLabel('Name', { exact: true }).fill('CI OpenBao zone')
  await vault.getByLabel('Zone IDs').fill('1234567890abcdef1234567890abcdef')
  await vault.getByLabel('Secret source', { exact: true }).selectOption('openbao')
  await vault.getByLabel('Secret path', { exact: true }).fill('openborg/cloudflare')
  await vault.getByLabel('Field', { exact: true }).fill('token')
  await vault.getByRole('button', { name: 'Save credential' }).click()
  await vault.getByRole('heading', { name: 'CI OpenBao zone' }).waitFor()
  const vaultRecords = await page.request.get(origin + '/api/vault')
  assert.doesNotMatch(await vaultRecords.text(), /openborg\/cloudflare|test-openbao-token-never-used/)
  await vault.getByRole('button', { name: 'Close', exact: true }).click()

  const agents = page.getByRole('navigation', { name: 'Agents' })
  async function boot(name) {
    await page.getByRole('button', { name: 'Create agent', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill(name)
    await dialog.getByLabel('Model', { exact: true }).locator('option[value="claude-sonnet-4-6"]').waitFor({ state: 'attached' })
    await dialog.getByRole('button', { name: 'Create agent', exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor()
    await page.getByRole('button', { name: 'Start computer' }).click()
    const canvas = page.getByLabel('Read-only Linux desktop').locator('canvas')
    await canvas.waitFor({ timeout: 60000 })
    await page.locator('.screen-message').waitFor({ state: 'hidden' })
    assert.equal(await canvas.evaluate(element => element.width), 1280)
    await page.getByText('Watch only', { exact: true }).waitFor()
  }
  async function terminal(command, expected) {
    await page.getByRole('button', { name: 'Terminal', exact: true }).click()
    const terminal = page.getByLabel('Agent terminal')
    await terminal.getByText(/borgdesk@/).first().waitFor()
    await page.keyboard.type(command)
    await page.keyboard.press('Enter')
    await terminal.getByText(expected, { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Release control' }).click()
    await page.getByText('Watch only', { exact: true }).waitFor()
  }

  const suffix = Date.now()
  const first = 'Browser check A ' + suffix
  const second = 'Browser check B ' + suffix
  await boot(first)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const files = page.getByRole('dialog', { name: 'Workspace files' })
  await files.getByLabel('File to upload').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Browser file fixture') })
  await files.getByRole('button', { name: 'Upload file' }).click()
  const downloadStarted = page.waitForEvent('download')
  await files.getByRole('link', { name: 'Download notes.txt' }).click()
  assert.equal((await downloadStarted).suggestedFilename(), 'notes.txt')
  await files.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Take over', exact: true }).click()
  await page.getByLabel('Controllable Linux desktop').locator('canvas').waitFor()
  await page.locator('.screen-message').waitFor({ state: 'hidden' })
  await page.getByText('Keyboard and mouse enabled', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Release control' }).click()
  await page.getByText('Watch only', { exact: true }).waitFor()

  await terminal('printf "this belongs to agent A\\n" > /workspace/isolation-check.txt && cat /workspace/isolation-check.txt', 'this belongs to agent A')
  await boot(second)
  await page.getByRole('button', { name: 'Model', exact: true }).click()
  const model = page.getByRole('dialog', { name: 'Agent model' })
  await model.getByLabel('Provider', { exact: true }).selectOption('openai')
  const modelPicker = model.getByLabel('Model', { exact: true })
  const refresh = model.getByRole('button', { name: 'Refresh model list' })
  await modelPicker.locator('option[value="gpt-6.2-sol"]').waitFor({ state: 'attached' })
  assert.equal(await modelPicker.locator('option[value="gpt-6.2-realtime"]').count(), 0)
  await refresh.click()
  await modelPicker.locator('option[value="gpt-6.3-fixture"]').waitFor({ state: 'attached' })
  await modelPicker.selectOption('gpt-6.3-fixture')
  await model.getByRole('button', { name: 'Save model' }).click()
  await page.getByText('gpt-6.3-fixture', { exact: true }).waitFor()
  await terminal('if test -e /workspace/isolation-check.txt; then echo shared; else echo isolated; fi', 'isolated')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByText('Computer is offline').waitFor()

  await agents.getByRole('button', { name: new RegExp(first) }).click()
  await page.getByText('Watch only', { exact: true }).waitFor()
  await terminal('cat /workspace/isolation-check.txt', 'this belongs to agent A')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByText('Computer is offline').waitFor()

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    storageState: await context.storageState(),
  })
  const phone = await mobile.newPage()
  await phone.goto(origin)
  await phone.getByRole('navigation', { name: 'Agents' }).getByRole('button', { name: new RegExp(first) }).tap()
  const computer = phone.getByRole('region', { name: 'Agent computer' })
  const conversation = phone.getByRole('region', { name: 'Conversation' })
  assert.ok((await computer.boundingBox()).y < (await conversation.boundingBox()).y, 'The computer should come first on phones')
  await phone.getByRole('button', { name: 'Start computer' }).tap()
  await computer.getByRole('button', { name: 'Take over', exact: true }).tap({ timeout: 60000 })
  await phone.getByLabel('Controllable Linux desktop').locator('canvas').waitFor()
  await computer.getByRole('button', { name: 'Expand desktop' }).tap()
  await computer.getByRole('button', { name: 'Exit expanded view' }).waitFor()
  await computer.getByRole('button', { name: 'Address bar' }).tap()
  await phone.getByRole('textbox', { name: 'Remote keyboard' }).fill('http://openborg.test/')
  await computer.getByRole('button', { name: 'Send text' }).tap()
  await computer.getByRole('button', { name: 'Enter', exact: true }).tap()
  await computer.getByRole('button', { name: 'Terminal', exact: true }).tap()
  const mobileTerminal = phone.getByLabel('Agent terminal')
  await mobileTerminal.getByText(/borgdesk@/).first().waitFor()
  await phone.keyboard.type("printf '{}' | socat - UNIX-CONNECT:/tmp/openborg-xdg/browser.sock,shut-down")
  await phone.keyboard.press('Enter')
  await mobileTerminal.getByText(/"title":"OpenBorg Fixture"/).waitFor()
  await computer.getByRole('button', { name: 'Release control' }).tap()
  await computer.getByRole('button', { name: 'Exit expanded view' }).tap()
  await phone.getByRole('button', { name: 'Stop', exact: true }).tap()
  await phone.getByText('Computer is offline').waitFor()
  await mobile.close()
})
