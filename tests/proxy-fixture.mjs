import { createServer } from 'node:http'

createServer((request, response) => {
  if (request.url !== 'http://openborg.test/') {
    return response.writeHead(403).end('Test proxy serves only openborg.test')
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end('<!doctype html><title>OpenBorg Fixture</title><h1>OpenBorg Fixture</h1>')
}).listen(3128, '0.0.0.0')
