const endpoint = process.env.RUNTIME_URL ?? 'http://runtime:3091'
const secret = process.env.RUNTIME_TOKEN
if (!secret || secret.length < 32) throw new Error('Set a random RUNTIME_TOKEN')

export class RuntimeError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const runtimeAuthorization = { authorization: 'Bearer ' + secret }
export const runtimeWs = (path: string) => new URL(path, endpoint.replace(/^http/, 'ws'))

export async function runtime<T = Record<string, never>>(path: string, method = 'GET', data?: unknown): Promise<T> {
  let response
  try {
    response = await fetch(new URL(path, endpoint), {
      method, headers: { ...runtimeAuthorization, ...(data ? { 'content-type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(35000),
    })
  } catch {
    throw new RuntimeError(503, 'Runtime manager unavailable')
  }
  if (response.status === 204) return {} as T
  const body = await response.json() as T & { error?: string }
  if (!response.ok) throw new RuntimeError(response.status, body.error ?? 'Runtime request failed')
  return body
}
