import { chromium } from 'playwright-core'
import { createServer } from 'node:net'
import { chmod, writeFile } from 'node:fs/promises'

const profile = process.env.OPENBORG_PROFILE ?? 'default'
if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(profile)) throw new Error('Invalid profile')
const browser = await chromium.launchPersistentContext(
  '/home/borgdesk/.config/openborg/profiles/' + profile,
  {
    executablePath: '/usr/bin/chromium',
    headless: false,
    handleSIGTERM: false,
    chromiumSandbox: true,
    args: ['--start-maximized'],
    ignoreDefaultArgs: ['--disable-extensions', '--enable-unsafe-swiftshader', '--unsafely-disable-devtools-self-xss-warnings'],
    viewport: null,
    proxy: { server: process.env.HTTP_PROXY },
    timeout: 20000,
  },
)
const watchPage = page => page.on('crash', () => { void page.close().catch(() => {}) })
browser.on('page', watchPage)
for (const page of browser.pages()) watchPage(page)
await (browser.pages()[0] ?? await browser.newPage()).evaluate(() => document.readyState)
browser.on('close', () => process.exit(1))
const socketPath = process.env.XDG_RUNTIME_DIR + '/browser.sock'
const server = createServer({ allowHalfOpen: true }, socket => {
  socket.setTimeout(24000, () => socket.destroy())
  const chunks = []
  let size = 0
  socket.on('error', () => {})
  socket.on('data', chunk => {
    size += chunk.length
    if (size > 8192) socket.destroy()
    else chunks.push(chunk)
  })
  socket.on('end', async () => {
    try {
      const request = JSON.parse(Buffer.concat(chunks).toString())
      const page = browser.pages().filter(tab => !tab.isClosed()).at(-1) ?? await browser.newPage()
      if (request.url) {
        const url = new URL(request.url)
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
          throw new Error('Use an HTTP or HTTPS URL without credentials')
        }
        await page.bringToFront()
        await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 18000 })
      }
      if (request.action) {
        const element = page.locator(request.selector)
        const options = { timeout: 6000 }
        if (request.action === 'click') await element.click(options)
        if (request.action === 'fill') await element.fill(request.value, options)
        if (request.action === 'press') await element.press(request.value, options)
      }
      const body = await page.locator('body').innerText({ timeout: 4000 }).catch(() => '')
      socket.end(JSON.stringify({ title: await page.title(), url: page.url(), text: body.slice(0, 12000) }))
    } catch (error) {
      socket.end(JSON.stringify({ error: String(error).slice(0, 1500) }))
    }
  })
})
server.listen(socketPath, async () => {
  await chmod(socketPath, 0o600)
  await writeFile(process.env.XDG_RUNTIME_DIR + '/ready', '')
})
// Close Chromium through Playwright so profile data is flushed before the container stops.
process.once('SIGTERM', async () => {
  browser.removeAllListeners('close')
  await browser.close()
  process.exit()
})
