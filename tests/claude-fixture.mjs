import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { openaiFixture } from './openai-fixture.mjs'
import { geminiFixture } from './gemini-fixture.mjs'

function call(id, name, input) {
  return { type: 'tool_use', id, name, input }
}
let openaiCatalogReads = 0
let lostSlackRequests = 0
createServer(async (request, response) => {
  if (request.method === 'GET' && request.url.startsWith('/v1/models')) {
    let catalog
    if (request.headers['x-api-key']) {
      catalog = { data: [{ id: 'claude-sonnet-4-6', created_at: '2026-02-17T00:00:00Z', display_name: 'Claude Sonnet 4.6' }], has_more: false }
    } else if (request.headers['x-goog-api-key']) {
      catalog = { models: [{ name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] }] }
    } else if (request.headers.authorization === 'Bearer openrouter-fixture') {
      catalog = { data: [{
        id: 'openrouter/auto', name: 'OpenRouter Auto',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['tools'],
      }] }
    } else if (request.headers.authorization === 'Bearer openborg-local') {
      catalog = { data: [{ id: 'fixture/model' }] }
    } else {
      catalog = { data: [{ id: 'gpt-6.2-sol', created: 10 }, { id: 'gpt-6.2-realtime', created: 20 }] }
      if (++openaiCatalogReads > 1) catalog.data.push({ id: 'gpt-6.3-fixture', created: 30 })
    }
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(catalog))
  }
  if (request.method === 'GET' && request.url === '/v1/language-models') {
    const model = { id: 'grok-4.7', input_modalities: ['text', 'image'], output_modalities: ['text'] }
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [model] }))
  }
  if (request.method === 'GET' && request.url === '/slack/recovery-observations') {
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ lostSlackRequests }))
  }
  if (request.method === 'POST' && request.url === '/google/token') {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const form = new URLSearchParams(Buffer.concat(chunks).toString())
    const verifier = form.get('code_verifier') ?? ''
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    if (form.get('code') !== 'google-code-fixture:' + challenge || form.get('grant_type') !== 'authorization_code' ||
        !/^[a-f0-9]{64}$/.test(verifier) ||
        form.get('client_secret') !== 'fixture-google-oauth-secret') {
      return response.writeHead(400).end()
    }
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      refresh_token: 'fixture-encrypted-google-refresh-token', scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    }))
  }
  const gemini = request.url.startsWith('/v1/models/gemini-3.8-flash:streamGenerateContent?')
  if (!gemini && !['/v1/messages', '/v1/responses', '/slack/chat.postMessage'].includes(request.url)) return response.writeHead(404).end()
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const payload = JSON.parse(Buffer.concat(chunks).toString())
  if (request.url === '/slack/chat.postMessage') {
    const { channel, text, mrkdwn, link_names, unfurl_links, unfurl_media } = payload
    if (request.headers.authorization !== 'Bearer xoxb-approved-message-fixture' ||
        channel !== 'C0123456789' || !['OpenBorg approved message', 'OpenBorg lost Slack receipt', 'OpenBorg unconfirmed message'].includes(text) ||
        [mrkdwn, link_names, unfurl_links, unfurl_media].some(value => value !== false)) {
      return response.writeHead(400).end()
    }
    if (text === 'OpenBorg lost Slack receipt') {
      lostSlackRequests++
      // The provider received the request, but the dispatcher is killed before any reply.
      return
    }
    if (text === 'OpenBorg unconfirmed message') return response.writeHead(503).end()
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }))
  }
  if (gemini) return geminiFixture(payload, response)
  if (request.url === '/v1/responses') {
    if (payload.model === 'openrouter/auto' && request.headers.authorization !== 'Bearer openrouter-fixture') {
      return response.writeHead(401).end()
    }
    return openaiFixture(payload, response)
  }
  const { messages, model, tools } = payload
  const last = messages.at(-1).content
  const promptIndex = messages.findLastIndex(message => message.role === 'user' && typeof message.content === 'string')
  const priorAssistantTurns = messages.slice(promptIndex + 1).filter(message => message.role === 'assistant').length
  const profileCheck = messages[promptIndex]?.content === 'Report the browser profile ID.'
  const monitoring = /^Check denied monitoring access for ([0-9a-f-]{36})\.$/.exec(messages[promptIndex]?.content)
  const slack = /^Propose (?:a|an) (Slack|lost-receipt Slack|unconfirmed Slack) message using ([0-9a-f-]{36})\.$/.exec(messages[promptIndex]?.content)
  let block
  if (slack) {
    if (!tools.some(tool => tool.name === 'slack_send')) block = { type: 'text', text: 'Slack send is unavailable.' }
    else if (!priorAssistantTurns) {
      const text = slack[1] === 'lost-receipt Slack' ? 'OpenBorg lost Slack receipt'
        : slack[1] === 'unconfirmed Slack' ? 'OpenBorg unconfirmed message' : 'OpenBorg approved message'
      block = call('toolu_slack', 'slack_send', { connection: slack[2], channel: 'C0123456789', text })
    }
    else block = { type: 'text', text: last[0].content[0].text }
  } else if (messages[promptIndex]?.content === 'Start the emergency stop fixture.') {
    block = priorAssistantTurns ? { type: 'text', text: 'The command finished.' }
      : call('toolu_halt', 'shell', { command: 'touch /workspace/halt-started && sleep 15 && touch /workspace/halt-finished' })
  } else if (messages[promptIndex]?.content === 'Check whether GitHub is available.') {
    if (/BEGIN (?:RSA )?PRIVATE KEY/.test(JSON.stringify(payload))) return response.writeHead(422).end()
    block = { type: 'text', text: tools.some(tool => tool.name === 'github') ? 'GitHub is available.' : 'GitHub is unavailable.' }
  } else if (monitoring) {
    if (JSON.stringify(payload).includes('cloud-token-smoke-secret')) return response.writeHead(422).end()
    if (!tools.some(tool => tool.name === 'digitalocean')) block = { type: 'text', text: 'DigitalOcean is unavailable.' }
    else if (!priorAssistantTurns) block = call('toolu_droplet', 'digitalocean', { connection: monitoring[1], resource: '9999', operation: 'droplet' })
    else block = { type: 'text', text: last[0].content[0].text }
  } else if (!priorAssistantTurns) {
    block = call('toolu_web', 'web', { url: 'http://openborg.test/' })
  } else if (profileCheck) {
    const marker = /Browser profile [0-9a-f-]{36}/.exec(last[0].content[0].text)?.[0]
    if (!marker) return response.writeHead(422).end()
    block = { type: 'text', text: marker }
  } else if (priorAssistantTurns === 1) {
    const text = last[0].content[0].text
    if (!text.includes('OpenBorg Fixture')) return response.writeHead(422).end()
    block = call('toolu_shell', 'shell', { command: "printf 'OpenBorg Fixture\n' > /workspace/report.txt && cat /workspace/report.txt" })
  } else if (priorAssistantTurns === 2) {
    if (!last[0].content[0].text.includes('OpenBorg Fixture')) return response.writeHead(422).end()
    block = call('toolu_screen', 'screenshot', {})
  } else {
    if (last[0].content[0].source?.media_type !== 'image/jpeg' || last[0].content[0].source.data.length < 100) {
      return response.writeHead(422).end()
    }
    block = { type: 'text', text: 'OpenBorg Fixture saved to /workspace/report.txt.' }
  }
  const event = (type, body) => response.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...body }) + '\n\n')
  const tool = block.type === 'tool_use'
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  event('message_start', { message: { id: 'msg_smoke', type: 'message', role: 'assistant', content: [], stop_reason: null, stop_sequence: null, model, usage: { input_tokens: 1, output_tokens: 0 } } })
  event('content_block_start', { index: 0, content_block: { ...block, ...(tool ? { input: {} } : { text: '' }) } })
  event('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } })
  event('content_block_stop', { index: 0 })
  event('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
  event('message_stop', {})
  response.end()
}).listen(8080, '0.0.0.0')
