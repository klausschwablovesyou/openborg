export const providerIds = ['anthropic', 'openai', 'xai', 'gemini', 'openrouter', 'compatible'] as const
export type Provider = typeof providerIds[number]

export const providerNames: Record<Provider, string> = {
  anthropic: 'Anthropic', openai: 'OpenAI', xai: 'xAI', gemini: 'Google Gemini', openrouter: 'OpenRouter', compatible: 'OpenAI-compatible',
}

export const providerSettings: Record<Provider, { requiredEnv: string; model: string; defaultModel: string }> = {
  anthropic: { requiredEnv: 'ANTHROPIC_API_KEY', model: 'ANTHROPIC_MODEL', defaultModel: 'claude-sonnet-4-6' },
  openai: { requiredEnv: 'OPENAI_API_KEY', model: 'OPENAI_MODEL', defaultModel: 'gpt-6.2-sol' },
  xai: { requiredEnv: 'XAI_API_KEY', model: 'XAI_MODEL', defaultModel: 'grok-4.7' },
  gemini: { requiredEnv: 'GEMINI_API_KEY', model: 'GEMINI_MODEL', defaultModel: 'gemini-3.8-flash' },
  openrouter: { requiredEnv: 'OPENROUTER_API_KEY', model: 'OPENROUTER_MODEL', defaultModel: 'openrouter/auto' },
  compatible: { requiredEnv: 'OPENBORG_COMPATIBLE_BASE_URL', model: 'OPENBORG_COMPATIBLE_MODEL', defaultModel: '' },
}

export function defaultModel(provider: Provider) {
  const settings = providerSettings[provider]
  return process.env[settings.model] || settings.defaultModel
}
