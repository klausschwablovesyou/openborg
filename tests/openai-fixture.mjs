export function openaiFixture({ input, model, store, tools }, response) {
  if (!Array.isArray(input) || store !== false || !tools?.some(tool => tool.type === 'function' && tool.name === 'shell')) {
    response.writeHead(422).end()
    return
  }
  const results = input.filter(item => item.type === 'function_call_output')
  const call = (id, name, args) => ({
    type: 'function_call', id: 'fc_' + id, call_id: 'call_' + id, name, arguments: JSON.stringify(args), status: 'completed',
  })
  let item
  if (results.length === 0) {
    item = call('screen', 'screenshot', {})
  } else if (results.length === 1) {
    const image = results[0].output?.[0]
    if (results[0].call_id !== 'call_screen' || image?.type !== 'input_image' || !image.image_url?.startsWith('data:image/jpeg;base64,')) {
      response.writeHead(422).end()
      return
    }
    item = call('shell', 'shell', { command: "printf 'OpenAI tools connected\n'" })
  } else {
    if (results.at(-1).call_id !== 'call_shell' || !results.at(-1).output.includes('OpenAI tools connected')) {
      response.writeHead(422).end()
      return
    }
    item = {
      type: 'message', id: 'msg_done', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: 'OpenAI tools connected.', annotations: [] }],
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
      id: 'resp_' + results.length, object: 'response', status: 'completed', model, output: [item],
      usage: {
        input_tokens: 140, input_tokens_details: { cached_tokens: 40 },
        output_tokens: 20, output_tokens_details: { reasoning_tokens: 12 }, total_tokens: 160,
      },
    },
  })
  response.end()
}
