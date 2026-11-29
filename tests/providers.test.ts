import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compatibleEndpoint } from '../apps/control/openai.ts'

test('a compatible endpoint can be private over HTTP, but sending an API key requires HTTPS', () => {
  assert.equal(compatibleEndpoint('http://ollama:11434/v1'), 'http://ollama:11434/v1')
  assert.equal(compatibleEndpoint('https://openrouter.ai/api/v1', 'test-token'), 'https://openrouter.ai/api/v1')
  assert.throws(() => compatibleEndpoint('http://ollama:11434/v1', 'test-token'), /HTTPS/)
  for (const endpoint of ['file:///var/run/docker.sock', 'https://user:token@server.example/v1', 'https://server.example/v1?key=secret']) {
    assert.throws(() => compatibleEndpoint(endpoint), /base URL/)
  }
})
