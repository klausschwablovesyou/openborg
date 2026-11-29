import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

const token = z.string().trim().regex(/^[A-Za-z0-9._~+/=-]{12,4000}$/)
export const mcpServer = z.object({
  endpoint: z.string().trim().max(500),
  token: token.optional(),
})
export const mcpRegistration = mcpServer.extend({
  tool: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
})
export type MCPServer = z.infer<typeof mcpServer>
export type MCPRegistration = z.infer<typeof mcpRegistration>
export type MCPTool = {
  name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; fingerprint: string
}

function exactEndpoint(value: string) {
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter a complete HTTPS MCP URL without credentials, query, or fragment')
  }
  return url.href
}

export function mcpEndpoint(value: string, allowlist = process.env.OPENBORG_MCP_ENDPOINTS ?? '') {
  const endpoint = exactEndpoint(value)
  const allowed = allowlist.split(',').map(item => item.trim()).filter(Boolean).map(exactEndpoint)
  if (!allowed.includes(endpoint)) throw new Error('This endpoint is outside OPENBORG_MCP_ENDPOINTS')
  return endpoint
}

function canonical(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(canonical)
  if (!data || typeof data !== 'object') return data
  return Object.fromEntries(Object.entries(data).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => [key, canonical(value)]))
}

function reviewedTool(tool: { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; annotations?: unknown }): MCPTool {
  const { name, description, inputSchema, outputSchema, annotations } = tool
  const contract = JSON.stringify(canonical({ name, description, inputSchema, outputSchema, annotations }))
  if (contract.length > 12_000) throw new Error('MCP tool definition is too large')
  return {
    name, description: description?.slice(0, 1000), inputSchema, outputSchema,
    fingerprint: createHash('sha256').update(contract).digest('hex'),
  }
}

async function withMCP<T>(server: MCPServer, signal: AbortSignal, work: (client: Client) => Promise<T>, send = fetch) {
  const endpoint = mcpEndpoint(server.endpoint)
  const client = new Client({ name: 'OpenBorg', version: '1' })
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: server.token ? { authorization: 'Bearer ' + server.token } : {}, redirect: 'error' },
    reconnectionOptions: { initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1, maxRetries: 0 },
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (url.href !== endpoint) throw new Error('MCP attempted to use an unapproved endpoint')
      const requestSignal = init?.signal ? AbortSignal.any([signal, init.signal]) : signal
      const response = await send(input, { ...init, signal: requestSignal, redirect: 'error' })
      if (!response.body) return response
      let remaining = 256_000
      const bounded = response.body.pipeThrough(new TransformStream<Uint8Array>({
        transform(chunk, output) {
          remaining -= chunk.byteLength
          if (remaining < 0) throw new Error('MCP response exceeded its size limit')
          output.enqueue(chunk)
        },
      }))
      return new Response(bounded, { status: response.status, statusText: response.statusText, headers: response.headers })
    },
  })
  try {
    await client.connect(transport, { signal, timeout: 15_000 })
    return await work(client)
  } finally {
    if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(() => {})
    await client.close()
  }
}

async function listTools(client: Client, signal: AbortSignal, token?: string) {
  const options = { signal, timeout: 15_000 }
  const tools: MCPTool[] = []
  let pages = 0
  let cursor: string | undefined
  do {
    if (++pages > 10) throw new Error('MCP listing exceeded the page limit')
    const page = await client.request({ method: 'tools/list', params: cursor ? { cursor } : undefined }, ListToolsResultSchema, options)
    if (tools.length + page.tools.length > 60) throw new Error('MCP server listed too many tools')
    for (const tool of page.tools) {
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(tool.name)) continue
      if (token && JSON.stringify(tool).includes(token)) throw new Error('MCP tool definition contains the access token')
      tools.push(reviewedTool(tool))
    }
    if (page.nextCursor && page.nextCursor === cursor) throw new Error('MCP server repeated a page')
    cursor = page.nextCursor
  } while (cursor)
  if (new Set(tools.map(tool => tool.name)).size !== tools.length) throw new Error('MCP server returned duplicate tool names')
  return tools
}

export function discoverMCP(server: MCPServer, signal: AbortSignal, send = fetch) {
  return withMCP(server, signal, client => listTools(client, signal, server.token), send)
}

export class MCPChanged extends Error {}

async function validateSchema(schema: Record<string, unknown>, data: unknown, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(1000)])
  deadline.throwIfAborted()
  // Validation runs off the dispatcher thread because MCP schemas can contain expensive expressions.
  const worker = new Worker(new URL('./mcp-schema.ts', import.meta.url), {
    workerData: { schema, data }, env: {}, resourceLimits: { maxOldGenerationSizeMb: 40, stackSizeMb: 2 },
  })
  let timeout: (() => void) | undefined
  try {
    return await new Promise<boolean>((resolve, reject) => {
      timeout = () => reject(new Error('MCP schema validation timed out'))
      deadline.addEventListener('abort', timeout, { once: true })
      worker.once('message', result => resolve(result === true))
      worker.once('error', reject)
      worker.once('exit', () => resolve(false))
    })
  } finally {
    if (timeout) deadline.removeEventListener('abort', timeout)
    await worker.terminate()
  }
}

export function invokeMCP(server: MCPRegistration, args: Record<string, unknown>, signal: AbortSignal, send = fetch) {
  return withMCP(server, signal, async client => {
    const tool = (await listTools(client, signal, server.token)).find(candidate => candidate.name === server.tool)
    if (!tool || tool.fingerprint !== server.fingerprint) throw new MCPChanged('The tool changed. Ask the owner to review it again.')
    if (!await validateSchema(tool.inputSchema, args, signal)) throw new Error('The arguments do not match the approved MCP schema')
    const result = await client.callTool({ name: tool.name, arguments: args }, undefined, { signal, timeout: 15_000 })
    if (!result.isError && tool.outputSchema && !await validateSchema(tool.outputSchema, result.structuredContent, signal)) {
      throw new Error('MCP result does not match the approved schema')
    }
    const content = Array.isArray(result.content) ? result.content.flatMap(part => part.type === 'text' ? [part.text] : []) : []
    const output = content.length ? content.join('\n') : result.structuredContent ? JSON.stringify(result.structuredContent) : ''
    const scrubbed = server.token ? output.replaceAll(server.token, '[redacted]') : output
    return (result.isError ? 'MCP tool reported an error. ' : '') + (scrubbed.slice(0, 8_000) || 'No text result')
  }, send)
}
