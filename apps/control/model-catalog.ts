import { z } from 'zod'
import { compatibleEndpoint, openRouterEndpoint } from './openai.ts'
import { providerSettings, type Provider } from './providers.ts'

export type CatalogModel = { id: string; label: string }
export type ModelCatalog = {
  models: CatalogModel[]
  defaultModel: string
  status: 'ready' | 'unavailable' | 'unconfigured' | 'pending'
  refreshing: boolean
}

const idSchema = z.string().max(100).regex(/^[a-zA-Z0-9_.:/-]+$/)
const sdkModel = z.object({ id: z.string(), created: z.number().optional(), created_at: z.string().optional(),
  display_name: z.string().optional(), capabilities: z.object({ image_input: z.object({ supported: z.boolean() }).optional() }).nullish(),
})
const geminiModel = z.object({ name: z.string(), displayName: z.string().optional(), supportedGenerationMethods: z.array(z.string()).default([]) })
const xaiModel = sdkModel.extend({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()),
  aliases: z.array(z.string()).optional() })
const openRouterModel = sdkModel.extend({
  name: z.string(),
  architecture: z.object({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()) }),
  supported_parameters: z.array(z.string()),
})
const byVersion = new Intl.Collator('en', { numeric: true })
const nonAgentModel = /(?:^|-)(?:audio|transcribe|tts|realtime|search|embedding|moderation|image|video|live|aqa)(?:-|$)/i

export function hasCatalogCredentials(provider: Provider) {
  return Boolean(process.env[providerSettings[provider].requiredEnv])
}

export async function listProviderModels(provider: Provider, signal: AbortSignal, send = fetch): Promise<CatalogModel[]> {
  const token = process.env[providerSettings[provider].requiredEnv]
  let base: string
  let headers: Record<string, string> = {}
  let path = 'models'
  switch (provider) {
    case 'anthropic':
      base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1'
      headers = { 'x-api-key': token ?? '', 'anthropic-version': '2023-06-01' }
      break
    case 'gemini':
      base = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com') + '/v1'
      headers = { 'x-goog-api-key': token ?? '' }
      break
    case 'xai':
      base = process.env.XAI_BASE_URL || 'https://api.x.ai/v1'
      headers = { authorization: 'Bearer ' + token }
      path = 'language-models'
      break
    case 'openai':
      base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'
      headers = { authorization: 'Bearer ' + token }
      if (process.env.OPENAI_ORG_ID) headers['openai-organization'] = process.env.OPENAI_ORG_ID
      if (process.env.OPENAI_PROJECT_ID) headers['openai-project'] = process.env.OPENAI_PROJECT_ID
      break
    case 'openrouter':
      base = openRouterEndpoint()
      headers = { authorization: 'Bearer ' + token }
      break
    case 'compatible': {
      const key = process.env.OPENBORG_COMPATIBLE_API_KEY || undefined
      base = compatibleEndpoint(token ?? '', key)
      headers = { authorization: 'Bearer ' + (key ?? 'openborg-local') }
      break
    }
  }
  const url = new URL(base.replace(/\/+$/, '') + '/' + path)
  const output: Array<CatalogModel & { date?: number }> = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    url.search = ''
    if (provider === 'anthropic') {
      url.searchParams.set('limit', '100')
      if (cursor) url.searchParams.set('after_id', cursor)
    }
    if (provider === 'gemini') {
      url.searchParams.set('pageSize', '100')
      if (cursor) url.searchParams.set('pageToken', cursor)
    }
    const response = await send(url, { headers: { ...headers, accept: 'application/json' }, redirect: 'error', signal })
    if (!response.ok) throw new CatalogRequestError(response.status)
    const body = await response.json()
    let next: string | undefined
    if (provider === 'gemini') {
      const data = z.object({ models: z.array(geminiModel).default([]), nextPageToken: z.string().optional() }).parse(body)
      for (const model of data.models) {
        if (!model.name.startsWith('models/') || !model.supportedGenerationMethods.includes('generateContent')) continue
        const id = model.name.slice(7)
        if (idSchema.safeParse(id).success && !nonAgentModel.test(id) && !id.includes('/')) {
          output.push({ id, label: model.displayName ?? id })
        }
      }
      next = data.nextPageToken
    } else if (provider === 'openrouter') {
      const data = z.object({ data: z.array(z.unknown()) }).parse(body)
      for (const entry of data.data) {
        const model = openRouterModel.safeParse(entry)
        if (!model.success) continue
        const { id, name, created, architecture, supported_parameters } = model.data
        if (idSchema.safeParse(id).success && architecture.input_modalities.includes('text') &&
            architecture.input_modalities.includes('image') && architecture.output_modalities.includes('text') &&
            supported_parameters.includes('tools')) {
          output.push({ id, label: name, date: created })
        }
      }
    } else if (provider === 'xai') {
      const data = z.object({ models: z.array(xaiModel) }).parse(body)
      for (const model of data.models) {
        if (!model.input_modalities.includes('text') || !model.output_modalities.includes('text')) continue
        for (const id of [model.id, ...(model.aliases ?? [])]) {
          if (!id.includes('/') && idSchema.safeParse(id).success) output.push({ id, label: id, date: model.created })
        }
      }
    } else {
      const data = z.object({ data: z.array(sdkModel), has_more: z.boolean().optional(), last_id: z.string().nullish() }).parse(body)
      for (const model of data.data) {
        if (!idSchema.safeParse(model.id).success) continue
        // The OpenAI list does not advertise Responses capabilities. Skip known non-agent model families.
        if (provider === 'openai' && (!/^(?:ft:)?(?:gpt-(?:[5-9]|\d{2,}|4\.1|4o)|codex-|o\d+(?:-|$))/i.test(model.id) || nonAgentModel.test(model.id))) continue
        if (provider === 'anthropic' && model.capabilities?.image_input?.supported === false) continue
        if (provider !== 'compatible' && model.id.includes('/')) continue
        output.push({ id: model.id, label: model.display_name ?? model.id,
          date: model.created ?? (model.created_at ? Date.parse(model.created_at) / 1000 : undefined) })
      }
      if (provider === 'anthropic' && data.has_more) {
        next = data.last_id ?? data.data.at(-1)?.id
        if (!next) throw new Error('Provider returned no cursor for the next catalog page')
      }
    }
    if (!next) {
      output.sort((a, b) => (b.date ?? 0) - (a.date ?? 0) || byVersion.compare(b.id, a.id))
      const unique = new Map<string, CatalogModel>()
      for (const { id, label } of output) if (!unique.has(id)) unique.set(id, { id, label: label.slice(0, 120) })
      return [...unique.values()]
    }
    if (next === cursor) throw new Error('Provider repeated the model catalog cursor')
    cursor = next
  }
  throw new Error('Provider model catalog exceeded its page limit')
}

export class CatalogRequestError extends Error {
  readonly status: number
  constructor(status: number) {
    super('Provider catalog request failed')
    this.status = status
  }
}
