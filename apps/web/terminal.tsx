import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { wsUrl, type Lease } from './computer-stream.ts'

export default function Shell({ agent, lease }: { agent: { id: string }; lease: Lease }) {
  const container = useRef<HTMLDivElement>(null)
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
    socket.onclose = () => terminal.writeln('\r\nTerminal disconnected')
    return () => {
      socket.onclose = null
      socket.close()
      input.dispose()
      terminal.dispose()
    }
  }, [agent.id, lease])
  return <div className="terminal" ref={container} aria-label="Agent terminal" />
}
