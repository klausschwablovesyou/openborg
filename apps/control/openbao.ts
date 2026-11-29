import { z } from 'zod'

const segment = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/
export const openbaoReference = z.object({
  mount: z.string().trim().regex(segment).default('secret'),
  path: z.string().trim().max(500).refine(value => value.split('/').every(part => segment.test(part)), 'Enter an OpenBao secret path'),
  field: z.string().trim().regex(segment),
})
export type OpenBaoReference = z.infer<typeof openbaoReference>

function settings() {
  const endpoint = URL.parse(process.env.OPENBAO_ADDR ?? '')
  const token = process.env.OPENBAO_TOKEN?.trim()
  if (!endpoint || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/' || endpoint.search || endpoint.hash || !token) return
  return { origin: endpoint.origin, token }
}

export function openbaoConfigured() {
  return !!settings()
}

export async function resolveOpenBao(input: OpenBaoReference, signal: AbortSignal, send = fetch) {
  const config = settings()
  if (!config) throw new Error('Set OPENBAO_ADDR and OPENBAO_TOKEN on the server')
  const reference = openbaoReference.parse(input)
  const endpoint = config.origin + '/v1/' + reference.mount + '/data/' + reference.path
  const response = await send(endpoint, {
    headers: { 'x-vault-token': config.token, accept: 'application/json' }, redirect: 'error', signal,
  })
  if (!response.ok) throw new Error('OpenBao could not read the referenced secret (HTTP ' + response.status + ')')
  const payload = z.object({ data: z.object({ data: z.record(z.string(), z.unknown()) }) }).parse(await response.json())
  const fields = payload.data.data
  if (!Object.hasOwn(fields, reference.field)) throw new Error('OpenBao did not return the referenced field')
  return z.string().min(1).max(12000).parse(fields[reference.field])
}
