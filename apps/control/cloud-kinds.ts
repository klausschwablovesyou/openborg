export const cloudKinds = ['digitalocean', 'cloudflare', 'new_relic'] as const
export type CloudKind = typeof cloudKinds[number]

export const cloudServices = {
  digitalocean: { name: 'DigitalOcean', resource: 'Droplet IDs', example: '123456789', operations: ['droplet', 'cpu'] },
  cloudflare: { name: 'Cloudflare', resource: 'Zone IDs', example: '32-character zone ID', operations: ['zone'] },
  new_relic: { name: 'New Relic', resource: 'Account IDs', example: '1234567', operations: ['transactions'] },
} as const

export function isCloudKind(kind: string): kind is CloudKind {
  return cloudKinds.some(service => service === kind)
}
