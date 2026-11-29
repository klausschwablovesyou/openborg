import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { _electron } from 'playwright-core'

const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url))
const desktop = new URL('../apps/desktop', import.meta.url)
const origin = process.env.OPENBORG_ORIGIN ?? 'http://localhost:4080'

test('the desktop client can watch and take over a Linux computer', { timeout: 120_000 }, async t => {
  const profile = await mkdtemp(join(tmpdir(), 'openborg-desktop-'))
  let electron
  t.after(async () => {
    await electron?.close()
    await rm(profile, { recursive: true, force: true })
  })
  electron = await _electron.launch({
    executablePath: requireDesktop('electron'),
    args: [fileURLToPath(desktop), '--user-data-dir=' + profile],
    chromiumSandbox: true,
  })
  const launcher = await electron.firstWindow()
  await launcher.getByLabel('Server address').fill(origin)
  const opening = electron.waitForEvent('window')
  await launcher.getByRole('button', { name: 'Connect', exact: true }).click()
  const page = await opening
  await page.getByLabel('Owner password').fill(process.env.OPENBORG_PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  assert.equal(await page.evaluate(() => typeof window.openborgLauncher), 'undefined')
  await page.getByRole('button', { name: 'Create agent', exact: true }).first().click()
  const agent = page.getByRole('dialog')
  const name = 'Desktop CI ' + Date.now()
  await agent.getByLabel('Name', { exact: true }).fill(name)
  await agent.getByLabel('Model', { exact: true }).locator('option[value="claude-sonnet-4-6"]').waitFor({ state: 'attached' })
  await agent.getByRole('button', { name: 'Create agent', exact: true }).click()
  await page.getByRole('heading', { name, exact: true }).waitFor()
  await page.getByRole('button', { name: 'Start computer' }).click()
  await page.getByLabel('Read-only Linux desktop').locator('canvas').waitFor({ timeout: 60_000 })
  await page.getByText('Watch only', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Take over', exact: true }).click()
  const screen = page.getByLabel('Controllable Linux desktop').locator('canvas')
  await screen.waitFor()
  await page.locator('.screen-message').waitFor({ state: 'hidden' })
  await page.getByText('Keyboard and mouse enabled', { exact: true }).waitFor()
  await screen.click()
  await page.keyboard.press('Control+l')
  await page.keyboard.type('http://openborg.test/', { delay: 30 })
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  const terminal = page.getByLabel('Agent terminal')
  await terminal.getByText(/borgdesk@/).first().waitFor()
  await page.keyboard.type("for n in {1..10}; do printf '{}' | socat - UNIX-CONNECT:/tmp/openborg-xdg/browser.sock,shut-down | grep -q 'OpenBorg Fixture' && { echo INPUT-CONFIRMED; break; }; sleep 1; done")
  await page.keyboard.press('Enter')
  await terminal.getByText('INPUT-CONFIRMED', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Release control', exact: true }).click()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByRole('button', { name: 'Start computer' }).waitFor()
})
