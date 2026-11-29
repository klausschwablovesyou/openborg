import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { wsUrl, type Lease } from './computer-stream.ts'

export default function Shell({ agent, lease }: { agent: { id: string }; lease: Lease }) {
  const container = useRef<HTMLDivElement>(null)
  const [disconnected, setDisconnected] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!container.current) return
    const terminal = new Terminal({ cursorBlink: true, cols: 90, rows: 25, fontSize: 13, theme: { background: '#10171b' } })
    terminal.open(container.current)
    terminal.focus()
    const socket = new WebSocket(wsUrl(agent, 'terminal', lease))
    socket.binaryType = 'arraybuffer'
    const encoder = new TextEncoder()
    const input = terminal.onData(data => { if (socket.readyState === WebSocket.OPEN) socket.send(encoder.encode(data)) })
    socket.onmessage = event => terminal.write(new Uint8Array(event.data))
    socket.onclose = () => setDisconnected(true)
    return () => {
      socket.onclose = null
      socket.close()
      input.dispose()
      terminal.dispose()
    }
  }, [agent.id, lease, attempt])
  return <div className="terminal" aria-label="Agent terminal">
    {disconnected && <button onClick={() => { setDisconnected(false); setAttempt(value => value + 1) }}>Reconnect terminal</button>}
    <div ref={container} />
  </div>
}
