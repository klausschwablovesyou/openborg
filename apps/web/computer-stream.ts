export type Lease = { key: string; until: number }

export function wsUrl(agent: { id: string }, mode: string, lease?: Lease) {
  const url = new URL('/ws/agents/' + agent.id + '/' + mode, location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  if (lease) url.searchParams.set('lease', lease.key)
  return url.toString()
}
