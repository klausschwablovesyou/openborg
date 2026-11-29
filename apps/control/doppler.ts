import { z } from 'zod'

export const dopplerReference = z.object({
  token: z.string().trim().regex(/^dp\.st\.[A-Za-z0-9._-]{12,300}$/),
  project: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,100}$/),
  config: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,100}$/),
  secret: z.string().trim().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,100}$/),
})
export type DopplerReference = z.infer<typeof dopplerReference>

export async function resolveDoppler(reference: DopplerReference, signal: AbortSignal, send = fetch) {
  const url = new URL('https://api.doppler.com/v3/configs/config/secret')
  url.search = new URLSearchParams({ project: reference.project, config: reference.config, name: reference.secret }).toString()
  const response = await send(url, {
    headers: { authorization: 'Bearer ' + reference.token, accept: 'application/json' },
    redirect: 'error', signal,
  })
  if (!response.ok) throw new Error('Doppler could not read the referenced secret (HTTP ' + response.status + ')')
  const { name, value } = z.object({ name: z.string(), value: z.object({ computed: z.string().min(1).max(12000) }) })
    .parse(await response.json())
  if (name !== reference.secret) throw new Error('Doppler returned a different secret')
  return value.computed
}
