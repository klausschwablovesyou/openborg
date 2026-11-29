import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discoverMCP, invokeMCP, mcpEndpoint, MCPChanged } from '../apps/control/mcp.ts'

const endpoint = 'https://fixture.example/mcp'
const token = 'fixture-bearer-token-only'
const server = { endpoint, token }
const inputSchema = { type: 'object', properties: { fish: { type: 'string' } }, required: ['fish'], additionalProperties: false }
const outputSchema = { type: 'object', properties: { fish: { type: 'string' } }, required: ['fish'], additionalProperties: false }

function testServer({
  schema = inputSchema, onCall = () => {}, reply = { fish: 'yellowfin' },
}: { schema?: object; onCall?: () => void; reply?: object } = {}): typeof fetch {
  return async (input, init) => {
    assert.equal(String(input), endpoint)
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + token)
    if (init?.method === 'GET') return new Response(null, { status: 405 })
    const rpc = JSON.parse(String(init?.body))
    let result: object
    switch (rpc.method) {
      case 'initialize':
        result = { protocolVersion: '2025-11-25', serverInfo: { name: 'fixture', version: '1' }, capabilities: { tools: {} } }
        break
      case 'notifications/initialized': return new Response(null, { status: 202 })
      case 'tools/list':
        result = { tools: [{ name: 'view_fish', description: 'Read fish data', inputSchema: schema, outputSchema }] }
        break
      case 'tools/call':
        onCall()
        assert.equal(rpc.params.name, 'view_fish')
        assert.deepEqual(rpc.params.arguments, { fish: 'tuna' })
        result = { content: [{ type: 'text', text: 'Small result. ' + token }], structuredContent: reply }
        break
      default: throw new Error('Unexpected MCP request ' + rpc.method)
    }
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result })
  }
}

test('MCP requires an exact approved HTTPS endpoint', () => {
  assert.equal(mcpEndpoint(endpoint, endpoint), endpoint)
  assert.throws(() => mcpEndpoint('https://fixture.example/other', endpoint), /outside/)
  assert.throws(() => mcpEndpoint('http://fixture.example/mcp', endpoint), /HTTPS/)
  assert.throws(() => mcpEndpoint('https://fixture.example/mcp?token=secret', endpoint), /HTTPS/)
})

test('MCP validates contracts, rejects drift, and redacts the bearer token', async () => {
  const previous = process.env.OPENBORG_MCP_ENDPOINTS
  process.env.OPENBORG_MCP_ENDPOINTS = endpoint
  const signal = AbortSignal.timeout(10_000)
  try {
    const [tool] = await discoverMCP(server, signal, testServer())
    const connection = { ...server, tool: tool.name, fingerprint: tool.fingerprint }
    let calls = 0
    const send = testServer({ onCall: () => { calls++ } })
    await assert.rejects(invokeMCP(connection, { fish: 7 }, signal, send), /arguments/)
    await assert.rejects(invokeMCP(connection, { fish: 'tuna' }, signal, testServer({
      schema: { ...inputSchema, description: 'different contract' }, onCall: () => { calls++ },
    })), MCPChanged)
    assert.equal(calls, 0)
    const result = await invokeMCP(connection, { fish: 'tuna' }, signal, send)
    assert.equal(result, 'Small result. [redacted]')
    assert.equal(calls, 1)
    await assert.rejects(invokeMCP(connection, { fish: 'tuna' }, signal, testServer({ reply: { fish: 3 } })), /output|result/)
  } finally {
    if (previous === undefined) delete process.env.OPENBORG_MCP_ENDPOINTS
    else process.env.OPENBORG_MCP_ENDPOINTS = previous
  }
})
