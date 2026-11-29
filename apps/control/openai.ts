import OpenAI from 'openai'
import type { Response, ResponseInput } from 'openai/resources/responses/responses'
import { availableTools, systemPrompt, type ModelTurn } from './model-tools.ts'

export async function runOpenAI(turn: ModelTurn, client?: OpenAI) {
  const api = client ?? new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 60000, maxRetries: 0 })
  const input: ResponseInput = [...turn.history]
  const instructions = systemPrompt(turn)
  for (let round = 0; round < 12; round++) {
    turn.signal.throwIfAborted()
    await turn.beginCall(round)
    const stream = await api.responses.create({
      model: turn.model, instructions, stream: true, store: false,
      max_output_tokens: 4096, parallel_tool_calls: false,
      include: ['reasoning.encrypted_content'],
      input,
      tools: availableTools(turn).map(tool => ({
        type: 'function', name: tool.name, description: tool.description, parameters: tool.input_schema, strict: false,
      })),
    }, { signal: turn.signal })

    let response: Response | undefined
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') turn.output(event.delta)
      if (event.type === 'response.completed' || event.type === 'response.incomplete' || event.type === 'response.failed') {
        response = event.response
      }
    }
    if (response?.usage) {
      const usage = response.usage
      await turn.reportUsage(round, {
      model: response.model,
      input: Math.max(0, usage.input_tokens - usage.input_tokens_details.cached_tokens),
      output: usage.output_tokens,
      cacheRead: usage.input_tokens_details.cached_tokens,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheWriteUnclassified: 0,
      reasoning: usage.output_tokens_details.reasoning_tokens,
      })
    }
    if (response?.status !== 'completed') throw new Error('OpenAI did not complete the response')
    for (const item of response.output) {
      if (item.type === 'message' || item.type === 'function_call' || (item.type === 'reasoning' && item.encrypted_content)) {
        input.push(item)
      }
    }
    const calls = response.output.filter(item => item.type === 'function_call')
    if (!calls.length) return
    for (const call of calls) {
      turn.signal.throwIfAborted()
      let parsed: unknown
      try { parsed = JSON.parse(call.arguments) } catch { parsed = undefined }
      const result = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? await turn.tool(call.name, parsed as Record<string, unknown>)
        : { text: 'Tool arguments must be a JSON object' }
      input.push({
        type: 'function_call_output', call_id: call.call_id,
        output: result.image ? [{ type: 'input_image', detail: 'auto', image_url: 'data:image/jpeg;base64,' + result.image }]
          : result.text || 'No output',
      })
    }
  }
  throw new Error('OpenAI reached the task turn limit')
}
