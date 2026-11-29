export function geminiFixture({ contents, tools }, response) {
  const reports = contents.flatMap(content => content.parts).filter(part => part.functionResponse)
  const signatures = contents.flatMap(content => content.parts).filter(part => part.thoughtSignature === 'ZmFkeQ==')
  if (!tools?.[0]?.functionDeclarations?.some(tool => tool.name === 'shell') || signatures.length !== reports.length) {
    response.writeHead(422).end()
    return
  }
  const call = (id, name, args) => ({ thoughtSignature: 'ZmFkeQ==', functionCall: { id, name, args } })
  let part
  if (reports.length === 0) {
    part = call('screen', 'screenshot', {})
  } else if (reports.length === 1) {
    const result = reports[0].functionResponse
    const image = result.parts?.[0]?.inlineData
    if (result.id !== 'screen' || image?.mimeType !== 'image/jpeg' || !image.data) {
      response.writeHead(422).end()
      return
    }
    part = call('shell', 'shell', { command: "printf 'Gemini tools connected\n'" })
  } else {
    const result = reports.at(-1).functionResponse
    if (result.id !== 'shell' || !result.response?.output?.includes('Gemini tools connected')) {
      response.writeHead(422).end()
      return
    }
    part = { text: 'Gemini tools connected.' }
  }
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const payload = {
    candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP', index: 0 }],
    modelVersion: 'gemini-3.8-flash',
    usageMetadata: { promptTokenCount: 140, cachedContentTokenCount: 40, candidatesTokenCount: 20, thoughtsTokenCount: 12, totalTokenCount: 172 },
  }
  response.end('data: ' + JSON.stringify(payload) + '\n\n')
}
