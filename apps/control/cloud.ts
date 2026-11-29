import { z } from 'zod'
import { dopplerReference, resolveDoppler } from './doppler.ts'
import { cloudServices, type CloudKind } from './cloud-kinds.ts'

const token = z.string().trim().regex(/^[a-zA-Z0-9._~+/=-]{12,500}$/)
const numericId = /^[1-9][0-9]{0,14}$/
const zoneId = /^[0-9a-f]{32}$/

export const cloudConnection = z.object({
  resources: z.array(z.string().trim().max(32)).min(1).max(30).transform(values => [...new Set(values)]),
  region: z.enum(['US', 'EU']).default('US'),
}).and(z.union([
  z.object({ token, doppler: z.undefined().optional() }),
  z.object({ doppler: dopplerReference, token: z.undefined().optional() }),
]))

export type CloudConnection = z.infer<typeof cloudConnection>
export const cloudRequest = z.object({
  connection: z.uuid(), resource: z.string().max(32), operation: z.string().max(20),
})

export function validCloudResource(kind: CloudKind, id: string) {
  if (kind === 'cloudflare') return zoneId.test(id)
  return numericId.test(id) && (kind !== 'new_relic' || Number(id) <= 2147483647)
}

export async function cloudRead(kind: CloudKind, connection: CloudConnection, resource: string, operation: string, signal: AbortSignal, send = fetch) {
  const operations: readonly string[] = cloudServices[kind].operations
  if (!validCloudResource(kind, resource) || !connection.resources.includes(resource) || !operations.includes(operation)) {
    throw new Error('Resource or operation outside the connection grant')
  }
  const secret = token.parse(connection.doppler ? await resolveDoppler(connection.doppler, signal, send) : connection.token)
  const headers = { accept: 'application/json', authorization: 'Bearer ' + secret }
  async function get(url: string) {
    const response = await send(url, { headers, redirect: 'error', signal })
    if (!response.ok) throw new Error('The service rejected the request')
    return response.json()
  }
  if (kind === 'digitalocean') {
    if (operation === 'droplet') {
      const payload = await get('https://api.digitalocean.com/v2/droplets/' + resource)
      const shape = z.object({ id: z.number(), name: z.string(), status: z.string(), region: z.object({ slug: z.string() }), size_slug: z.string() })
      return JSON.stringify(shape.parse(payload.droplet))
    }
    const end = Math.floor(Date.now() / 1000)
    const query = new URLSearchParams({ host_id: resource, start: String(end - 3600), end: String(end) })
    const payload = await get('https://api.digitalocean.com/v2/monitoring/metrics/droplet/cpu?' + query)
    if (payload.status !== 'success') throw new Error('The service did not return metrics')
    const shape = z.array(z.object({ metric: z.object({ mode: z.string() }), values: z.array(z.tuple([z.number(), z.string()])) }))
    const series = shape.parse(payload.data?.result).slice(0, 12).map(({ metric, values }) => ({ mode: metric.mode, values: values.slice(-12) }))
    return JSON.stringify({ units: 'CPU seconds, cumulative counters', series })
  }
  if (kind === 'cloudflare') {
    const payload = await get('https://api.cloudflare.com/client/v4/zones/' + resource)
    if (payload.success !== true) throw new Error('Cloudflare did not return the zone')
    const shape = z.object({ id: z.string(), name: z.string(), status: z.string(), paused: z.boolean(), type: z.string() })
    return JSON.stringify(shape.parse(payload.result))
  }
  const endpoint = connection.region === 'EU' ? 'https://api.eu.newrelic.com/graphql' : 'https://api.newrelic.com/graphql'
  const response = await send(endpoint, {
    method: 'POST', redirect: 'error', signal,
    headers: { accept: 'application/json', 'api-key': secret, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: 'query Health($id: Int!) { actor { account(id: $id) { nrql(query: "SELECT count(*) AS transactions, percentage(count(*), WHERE error IS true) AS errorPercent, average(duration) AS averageDurationSeconds FROM Transaction SINCE 1 HOUR AGO") { results } } } }',
      variables: { id: Number(resource) },
    }),
  })
  if (!response.ok) throw new Error('New Relic rejected the request')
  const payload = await response.json()
  if (payload.errors?.length) throw new Error('New Relic did not return metrics')
  const row = z.object({ transactions: z.number(), errorPercent: z.number().nullable(), averageDurationSeconds: z.number().nullable() })
  const results = z.array(row).max(1).parse(payload.data?.actor?.account?.nrql?.results)
  return JSON.stringify({ windowMinutes: 60, results })
}
