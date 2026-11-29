import { chromium } from 'playwright-core'

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', chromiumSandbox: true })
try {
  const page = await browser.newPage()
  await page.goto('chrome://bookmarks/')
  await page.getByText('OpenBorg add-ons', { exact: true }).first().click({ timeout: 10_000 })
  await page.getByText('ChatGPT', { exact: true }).waitFor()
  await page.getByText('Claude in Chrome', { exact: true }).waitFor()
} finally {
  await browser.close()
}
