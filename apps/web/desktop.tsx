import { useEffect, useRef, useState, type FormEvent } from 'react'
import RFB from '@novnc/novnc'
import { wsUrl, type Lease } from './computer-stream.ts'

export default function Desktop({ agent, lease }: { agent: { id: string }; lease?: Lease }) {
  const screen = useRef<HTMLDivElement>(null)
  const [connection, setConnection] = useState('Connecting…')
  const [attempt, retry] = useState(0)
  const [remoteText, setRemoteText] = useState('')
  const client = useRef<RFB | null>(null)
  useEffect(() => {
    if (!screen.current) return
    const rfb = new RFB(screen.current, wsUrl(agent, lease ? 'control' : 'watch', lease))
    rfb.viewOnly = !lease
    rfb.scaleViewport = true
    const connected = () => {
      client.current = rfb
      setConnection('')
    }
    const closed = () => {
      client.current = null
      setConnection('Desktop disconnected')
    }
    rfb.addEventListener('connect', connected)
    rfb.addEventListener('disconnect', closed)
    return () => {
      client.current = null
      rfb.removeEventListener('connect', connected)
      rfb.removeEventListener('disconnect', closed)
      rfb.disconnect()
    }
  }, [agent.id, lease, attempt])
  function sendText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client.current) return
    for (const character of remoteText) {
      const point = character.codePointAt(0)!
      client.current.sendKey(point <= 0xff ? point : 0x01000000 | point)
    }
    setRemoteText('')
  }

  return <>
    <div className="screen">
      <div className="rfb" ref={screen} aria-label={lease ? 'Controllable Linux desktop' : 'Read-only Linux desktop'} />
    {connection && <div className="screen-message">
      <span>{connection}</span>
      {connection === 'Desktop disconnected' && <button onClick={() => { setConnection('Connecting…'); retry(n => n + 1) }}>Reconnect</button>}
    </div>}
    </div>
    {lease && <div className="touch-controls mobile-only">
      <form onSubmit={sendText}>
        <label className="visually-hidden" htmlFor={'remote-text-' + agent.id}>Remote keyboard</label>
        <input id={'remote-text-' + agent.id} placeholder="Type on remote desktop" aria-label="Remote keyboard"
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          value={remoteText} maxLength={1024} onChange={event => setRemoteText(event.target.value)} />
        <button disabled={!!connection || !remoteText}>Send text</button>
      </form>
      <div className="touch-keys" aria-label="Remote desktop keys">
        <button disabled={!!connection} onClick={() => {
          const remote = client.current
          remote?.sendKey(0xffe3, 'ControlLeft', true)
          remote?.sendKey(0x6c, 'KeyL')
          remote?.sendKey(0xffe3, 'ControlLeft', false)
        }}>Address bar</button>
        <button disabled={!!connection} onClick={() => client.current?.sendKey(0xff09, 'Tab')}>Tab</button>
        <button disabled={!!connection} onClick={() => client.current?.sendKey(0xff0d, 'Enter')}>Enter</button>
        <button disabled={!!connection} onClick={() => client.current?.sendKey(0xff1b, 'Escape')}>Esc</button>
        <button disabled={!!connection} onClick={() => client.current?.sendKey(0xff08, 'Backspace')}>Backspace</button>
      </div>
    </div>}
  </>
}
