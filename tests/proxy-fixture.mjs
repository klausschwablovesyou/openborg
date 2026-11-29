import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

createServer((request, response) => {
  if (request.url !== 'http://openborg.test/') {
    return response.writeHead(403).end('Test proxy serves only openborg.test')
  }
  const profile = /(?:^|;\s*)profile=([0-9a-f-]{36})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1] ?? randomUUID()
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'set-cookie': 'profile=' + profile + '; Max-Age=3600; Path=/; SameSite=Lax; HttpOnly',
  })
  response.end('<!doctype html><title>OpenBorg Fixture</title><h1>OpenBorg Fixture</h1><p>Browser profile ' + profile + '</p>')
}).listen(3128, '0.0.0.0')
