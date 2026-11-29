import { lookup } from 'node:dns/promises'
import { createServer, request, type OutgoingHttpHeaders } from 'node:http'
import { connect } from 'node:net'
import ipaddr from 'ipaddr.js'

export function publicAddress(address: string) {
  const ip = ipaddr.process(address)
  const blocked = ip.kind() === 'ipv6' && [
    '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20', '64:ff9b::/96', '64:ff9b:1::/48',
  ].some(cidr => {
    const [base, bits] = ipaddr.parseCIDR(cidr)
    return (ip as ipaddr.IPv6).match(base as ipaddr.IPv6, bits)
  })
  return ip.range() === 'unicast' && !blocked
}

const hostname = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/
const normalizeHost = (value: string) => value.toLowerCase().replace(/\.$/, '')

export function egressHosts(value: string) {
  if (!value.trim()) return new Set<string>()
  const hosts = value.split(',').map(host => normalizeHost(host.trim()))
  if (hosts.some(host => host.length > 253 || !hostname.test(host))) {
    throw new Error('OPENBORG_EGRESS_HOSTS must be a comma-separated list of exact hostnames')
  }
  return new Set(hosts)
}

const resolveAll = (host: string) => lookup(host, { all: true })

export async function destination(raw: string, protocol: string, allowed: ReadonlySet<string>, resolve = resolveAll) {
  const url = new URL(raw)
  if (url.protocol !== protocol || url.username || url.password ||
      (url.port && url.port !== (protocol === 'https:' ? '443' : '80'))) {
    throw new Error('Unsupported web destination')
  }
  const host = normalizeHost(url.hostname.replace(/^\[|\]$/g, ''))
  if (allowed.size && !allowed.has(host)) throw new Error('Destination is outside the host allowlist')
  const addresses = await resolve(host)
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
    throw new Error('Private destinations are denied')
  }
  return { url, address: addresses[0].address }
}

if (process.argv[1]?.endsWith('/egress.ts')) {
  const allowed = egressHosts(process.env.OPENBORG_EGRESS_HOSTS ?? '')
  const server = createServer(async (req, res) => {
    try {
      const { url, address } = await destination(req.url ?? '', 'http:', allowed)
      const headers: OutgoingHttpHeaders = { ...req.headers, host: url.host }
      delete headers['proxy-authorization']
      delete headers['proxy-connection']
      const upstream = request({
        host: address, port: 80, method: req.method,
        path: url.pathname + url.search, headers, timeout: 30000,
      }, data => {
        res.writeHead(data.statusCode ?? 502, data.headers)
        data.pipe(res)
      })
      upstream.on('timeout', () => upstream.destroy())
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502)
        res.end()
      })
      res.on('close', () => upstream.destroy())
      req.pipe(upstream)
    } catch {
      res.writeHead(403).end('Destination denied')
    }
  })
  server.on('connect', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    try {
      const authority = req.url ?? ''
      if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\]):443$/i.test(authority)) throw new Error()
      const { address } = await destination('https://' + authority, 'https:', allowed)
      if (socket.destroyed) return
      const upstream = connect(443, address)
      socket.pause()
      upstream.setTimeout(60000, () => upstream.destroy())
      upstream.on('error', () => socket.destroy())
      upstream.on('close', () => socket.destroy())
      socket.on('close', () => upstream.destroy())
      upstream.once('connect', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) upstream.write(head)
        upstream.pipe(socket).pipe(upstream)
        socket.resume()
      })
    } catch {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    }
  })
  server.listen(3128, '0.0.0.0')
}
