export const providerIds = ['anthropic', 'openai', 'xai', 'gemini'] as const
export type Provider = typeof providerIds[number]

export const providerNames: Record<Provider, string> = {
  anthropic: 'Anthropic', openai: 'OpenAI', xai: 'xAI', gemini: 'Google Gemini',
}

export const providerSettings: Record<Provider, { key: string; model: string; defaultModel: string }> = {
  anthropic: { key: 'ANTHROPIC_API_KEY', model: 'ANTHROPIC_MODEL', defaultModel: 'claude-sonnet-4-6' },
  openai: { key: 'OPENAI_API_KEY', model: 'OPENAI_MODEL', defaultModel: 'gpt-6.2-sol' },
  xai: { key: 'XAI_API_KEY', model: 'XAI_MODEL', defaultModel: 'grok-4.7' },
  gemini: { key: 'GEMINI_API_KEY', model: 'GEMINI_MODEL', defaultModel: 'gemini-3.8-flash' },
}

export function defaultModel(provider: Provider) {
  const settings = providerSettings[provider]
  return process.env[settings.model] || settings.defaultModel
}
