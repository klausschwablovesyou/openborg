import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarizeUsage } from '../apps/control/usage.ts'

const usage = {
  model: 'gpt-6.2-sol', input: 100, output: 20, cacheRead: 40,
  cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnclassified: 0, reasoning: 12,
}

test('prices only uncached input at the regular rate and does not double-count reasoning', () => {
  const result = summarizeUsage('openai', usage)
  assert.equal(result.inputTokens, 140)
  assert.equal(result.outputTokens, 20)
  assert.equal(result.reasoningTokens, 12)
  assert.equal(result.estimatedMicros, 404)
})

test('normalizes Claude cache writes and keeps unknown costs separate from zero', () => {
  const cache = { ...usage, model: 'claude-sonnet-4-6', cacheWriteUnclassified: 50, cacheWrite5m: 40, cacheWrite1h: 10 }
  const result = summarizeUsage('anthropic', cache)
  assert.equal(result.inputTokens, 190)
  assert.equal(result.cacheWrite, 50)
  assert.equal(result.estimatedMicros, 822)
  assert.equal(summarizeUsage('anthropic', { ...cache, cacheWrite5m: 0 }).estimatedMicros, null)
  assert.equal(summarizeUsage('openai', { ...usage, model: 'unknown' }).estimatedMicros, null)
})
