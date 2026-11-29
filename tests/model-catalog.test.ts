import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listProviderModels } from '../apps/control/model-catalog.ts'

const signal = AbortSignal.timeout(5000)

test('the Claude catalog follows provider pagination and keeps display names', async () => {
  const send: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.pathname, '/v1/models')
    assert.equal(new Headers(options?.headers).get('anthropic-version'), '2023-06-01')
    assert.equal(options?.redirect, 'error')
    if (!url.searchParams.has('after_id')) {
      return Response.json({ data: [{ id: 'claude-older', display_name: 'Claude Older', created_at: '2025-08-01' }], last_id: 'claude-older', has_more: true })
    }
    assert.equal(url.searchParams.get('after_id'), 'claude-older')
    return Response.json({ data: [{ id: 'claude-latest', display_name: 'Claude Latest', created_at: '2026-08-01' }], has_more: false })
  }
  const models = await listProviderModels('anthropic', signal, send)
  assert.deepEqual(models, [{ id: 'claude-latest', label: 'Claude Latest' }, { id: 'claude-older', label: 'Claude Older' }])
})

test('Gemini keeps generation models and skips embedding and live models', async () => {
  const models = await listProviderModels('gemini', signal, async input => {
    assert.equal(new URL(String(input)).pathname, '/v1/models')
    return Response.json({ models: [
      { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-3.8-live', supportedGenerationMethods: ['bidiGenerateContent'] },
    ] })
  })
  assert.deepEqual(models, [{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' }])
})

test('OpenAI keeps recent text and Codex IDs from the account list', async () => {
  const models = await listProviderModels('openai', signal, async () => Response.json({ data: [
    { id: 'gpt-7', created: 50 }, { id: 'gpt-6-realtime', created: 40 },
    { id: 'gpt-5.3-codex', created: 30 }, { id: 'gpt-image-3', created: 20 },
  ] }))
  assert.deepEqual(models.map(model => model.id), ['gpt-7', 'gpt-5.3-codex'])
})

test('xAI reads the language catalog and preserves selectable aliases', async () => {
  const models = await listProviderModels('xai', signal, async input => {
    assert.equal(new URL(String(input)).pathname, '/v1/language-models')
    return Response.json({ models: [{ id: 'grok-4.7', aliases: ['grok-latest'], input_modalities: ['text'], output_modalities: ['text'] }] })
  })
  assert.deepEqual(models.map(model => model.id).sort(), ['grok-4.7', 'grok-latest'])
})

test('OpenRouter preserves namespaced models with tool calling and desktop image input', async () => {
  const agentModel = {
    id: 'openrouter/auto', name: 'OpenRouter Auto',
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    supported_parameters: ['tools'],
  }
  const models = await listProviderModels('openrouter', signal, async (input, options) => {
    assert.equal(String(input), 'https://openrouter.ai/api/v1/models')
    assert.equal(options?.redirect, 'error')
    return Response.json({ data: [
      agentModel,
      { ...agentModel, id: 'example/text', architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
      { ...agentModel, id: 'example/no-tools', supported_parameters: [] },
      { id: 'example/missing-metadata' },
    ] })
  })
  assert.deepEqual(models, [{ id: 'openrouter/auto', label: 'OpenRouter Auto' }])
})
