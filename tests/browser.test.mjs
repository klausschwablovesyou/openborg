import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'

const origin = process.env.OPENBORG_ORIGIN ?? 'http://localhost:4080'
const ownerPassword = process.env.OPENBORG_PASSWORD

test('the owner can sign in with a passkey and operate two isolated agent computers', { timeout: 180000 }, async t => {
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

  const agents = page.getByRole('navigation', { name: 'Agents' })
  async function boot(name) {
    await page.getByRole('button', { name: 'Create agent', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill(name)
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
  await model.getByRole('button', { name: 'Save model' }).click()
  await page.getByText('gpt-6.2-sol', { exact: true }).waitFor()
  await terminal('if test -e /workspace/isolation-check.txt; then echo shared; else echo isolated; fi', 'isolated')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByText('Computer is offline').waitFor()

  await agents.getByRole('button', { name: new RegExp(first) }).click()
  await page.getByText('Watch only', { exact: true }).waitFor()
  await terminal('cat /workspace/isolation-check.txt', 'this belongs to agent A')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByText('Computer is offline').waitFor()
})
