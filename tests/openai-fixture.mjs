export function openaiFixture({ include, input, model, store, tools }, response) {
  if (!Array.isArray(input) || store !== false || !tools?.some(tool => tool.type === 'function' && tool.name === 'shell')) {
    response.writeHead(422).end()
    return
  }
  const results = input.filter(item => item.type === 'function_call_output')
  const grok = model === 'grok-4.7'
  const openrouter = model === 'openrouter/auto'
  const compatible = model === 'fixture/model' || openrouter
  const label = grok ? 'Grok' : openrouter ? 'OpenRouter' : compatible ? 'Compatible' : 'OpenAI'
  if (compatible && include !== undefined) {
    response.writeHead(422).end()
    return
  }
  if (grok && results.length && input.filter(item => item.type === 'reasoning' && item.encrypted_content === 'test-only').length !== results.length) {
    response.writeHead(422).end()
    return
  }
  const call = (id, name, args) => ({
    type: 'function_call', id: 'fc_' + id, call_id: 'call_' + id, name, arguments: JSON.stringify(args), status: 'completed',
  })
  let item
  if (results.length === 0) {
    item = call('screen', 'screenshot', {})
  } else if (results.length === 1) {
    const image = grok || compatible ? input.at(-1)?.content?.[0] : results[0].output?.[0]
    if (results[0].call_id !== 'call_screen' || image?.type !== 'input_image' || !image.image_url?.startsWith('data:image/jpeg;base64,')) {
      response.writeHead(422).end()
      return
    }
    item = call('shell', 'shell', { command: "printf '" + label + " tools connected\n'" })
  } else {
    if (results.at(-1).call_id !== 'call_shell' || !results.at(-1).output.includes(label + ' tools connected')) {
      response.writeHead(422).end()
      return
    }
    item = {
      type: 'message', id: 'msg_done', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: label + ' tools connected.', annotations: [] }],
    }
  }
  let sequence = 0
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const event = (type, payload) => response.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, sequence_number: sequence++, ...payload }) + '\n\n')
  if (item.type === 'message') {
    event('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: item.content[0].text })
  }
  event('response.completed', {
    response: {
      id: 'resp_' + results.length, object: 'response', status: 'completed', model,
      output: grok && item.type === 'function_call' ? [{ type: 'reasoning', id: 'rs_' + results.length, summary: [], encrypted_content: 'test-only' }, item] : [item],
      usage: {
        input_tokens: 140, output_tokens: 20, total_tokens: 160,
        ...(openrouter ? { cost: results.length === 0 ? 0 : 0.0012 } : {}),
        ...(grok ? { cost_in_usd_ticks: 37756000 }
          : { input_tokens_details: { cached_tokens: 40 }, output_tokens_details: { reasoning_tokens: 12 } }),
      },
    },
  })
  response.end()
}
