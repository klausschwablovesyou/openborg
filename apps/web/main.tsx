import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import RFB from '@novnc/novnc'
import {
  browserSupportsWebAuthn, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import './style.css'
import { Billing } from './billing.tsx'
import { Vault } from './vault.tsx'
import { Automations } from './automations.tsx'
import { Files } from './files.tsx'
import { providerIds, providerNames, type Provider } from '../control/providers.ts'

type Agent = { id: string; name: string; provider: Provider; model: string; resolution: string }
type Run = { id: string; prompt: string; output: string; activity: string[]; status: string; error: string | null; cancel_requested: boolean; profile: string }
type Computer = { status: 'stopped' | 'starting' | 'running'; ownerControl: boolean }
type Lease = { key: string; until: number }
type Passkey = { id: string; label: string }
const activeRun = (run: Run) => run.status === 'running' || run.status === 'queued'

async function api<T>(path: string, data?: unknown): Promise<T> {
  const response = await fetch('/api' + path, data === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  })
  if (response.status === 204) return undefined as T
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? 'Request failed')
  return body as T
}

function wsUrl(agent: Agent, mode: string, lease?: Lease) {
  const url = new URL('/ws/agents/' + agent.id + '/' + mode, location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  if (lease) url.searchParams.set('lease', lease.key)
  return url.toString()
}

function Desktop({ agent, lease }: { agent: Agent; lease?: Lease }) {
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

function Shell({ agent, lease }: { agent: Agent; lease: Lease }) {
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

function Brand() {
  return <div className="brand"><span className="brand-icon"><img src="/brand/port-mark.png" alt="" /></span><span>OpenBorg</span></div>
}

function ManagePasskeys({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [keys, setKeys] = useState<Passkey[]>([])
  const [label, setLabel] = useState('My passkey')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = async () => setKeys(await api<Passkey[]>('/passkeys'))
  useEffect(() => {
    dialog.current?.showModal()
    refresh().catch(failure => setError(failure.message))
  }, [])
  async function update(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action(); await refresh() }
    catch (failure) { setError((failure as Error).message) }
    finally { setBusy(false) }
  }
  return <dialog ref={dialog} onCancel={close} aria-labelledby="passkey-title">
    <form className="create-form" onSubmit={event => {
      event.preventDefault()
      void update(async () => {
        const { options, attempt } = await api<{ options: PublicKeyCredentialCreationOptionsJSON; attempt: string }>('/passkeys/register/start', {})
        const response = await startRegistration({ optionsJSON: options })
        await api('/passkeys/register/finish', { attempt, response, label })
      })
    }}>
      <h2 id="passkey-title">Passkeys</h2>
      <p>Add a device for passwordless sign-in. Your owner password remains available.</p>
      {keys.map(key => <div className="key-row" key={key.id}>
        <span>{key.label}</span><button type="button" disabled={busy} onClick={() => {
          if (confirm('Remove this passkey?')) void update(async () => { await api('/passkeys/' + key.id + '/remove', {}) })
        }}>Remove</button>
      </div>)}
      <label>Passkey name<input value={label} onChange={event => setLabel(event.target.value)} maxLength={60} required /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button type="button" onClick={close}>Close</button><button className="primary" disabled={busy}>Add passkey</button></div>
    </form>
  </dialog>
}

function ModelFields({ agent }: { agent?: Agent }) {
  const [provider, setProvider] = useState<Provider>(agent?.provider ?? 'anthropic')
  const [model, setModel] = useState(agent?.model ?? '')
  return <>
    <label>Provider<select name="provider" aria-label="Provider" value={provider} onChange={event => {
      setProvider(event.target.value as Provider)
      setModel('')
    }}>{providerIds.map(id => <option key={id} value={id}>{providerNames[id]}</option>)}</select></label>
    <label>Model ID<input name="model" value={model} onChange={event => setModel(event.target.value)} placeholder="Server default" maxLength={100} /></label>
  </>
}

function EditModel({ agent, close, saved }: { agent: Agent; close: () => void; saved: (agent: Agent) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} onCancel={close} aria-labelledby="model-title">
    <form className="create-form" onSubmit={async event => {
      event.preventDefault()
      setPending(true)
      setError('')
      try {
        saved(await api<Agent>('/agents/' + agent.id + '/model', Object.fromEntries(new FormData(event.currentTarget))))
      } catch (failure) {
        setError((failure as Error).message)
      } finally {
        setPending(false)
      }
    }}>
      <h2 id="model-title">Agent model</h2>
      <ModelFields agent={agent} />
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={pending}>Save model</button></div>
    </form>
  </dialog>
}

function BrowserProfiles({ agent, canSwitch, close }: { agent: Agent; canSwitch: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<{ active: string; profiles: { id: string; name: string }[] }>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = '/agents/' + agent.id
  const refresh = async () => setList(await api<typeof list>(path + '/profiles'))
  useEffect(() => {
    dialog.current?.showModal()
    refresh().catch(failure => setError(failure.message))
  }, [path])
  async function update(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action(); await refresh() }
    catch (failure) { setError((failure as Error).message) }
    finally { setBusy(false) }
  }
  return <dialog ref={dialog} onCancel={close} aria-labelledby="profiles-title">
    <div className="create-form">
      <h2 id="profiles-title">Browser profiles</h2>
      <p>{canSwitch ? 'Select which profile to open the next time this computer starts.' : 'Stop the computer before switching profiles.'}</p>
      {list ? list.profiles.map(profile => <div key={profile.id} className="key-row">
        <span>{profile.name}</span>
        {profile.id === list.active ? <span className="chip">Selected</span> :
          <button disabled={!canSwitch || busy} onClick={() => update(async () => { await api(path + '/profile', { profile: profile.id }) })} aria-label={'Use profile ' + profile.name}>Use profile</button>}
      </div>) : <p role="status">Loading profiles…</p>}
      <form className="profile-form" onSubmit={event => {
        event.preventDefault()
        void update(async () => {
          await api(path + '/profiles', { name })
          setName('')
        })
      }}>
        <label>New profile name<input value={name} placeholder="Work" onChange={event => setName(event.target.value)} required maxLength={40} /></label>
        <button type="submit" disabled={busy || !name.trim()}>Add profile</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button onClick={close}>Close</button></div>
    </div>
  </dialog>
}

function CreateAgent({ close, create }: { close: () => void; create: (agent: Agent) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const agent = await api<Agent>('/agents', Object.fromEntries(new FormData(event.currentTarget)))
      create(agent)
    } catch (failure) { setError((failure as Error).message) }
    finally { setSaving(false) }
  }
  return <dialog ref={dialog} onCancel={close} aria-labelledby="create-title">
    <form className="create-form" onSubmit={submit}>
      <h2 id="create-title">Create an agent</h2>
      <label>Name<input name="name" placeholder="Researcher" required maxLength={80} autoFocus /></label>
      <label>Instructions<textarea name="instructions" rows={4} placeholder="What should this agent do?" maxLength={4000} /></label>
      <ModelFields />
      <label>Desktop resolution<select name="resolution"><option>1280x800</option><option>1600x900</option><option>1920x1080</option></select></label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={saving}>{saving ? 'Creating…' : 'Create agent'}</button></div>
    </form>
  </dialog>
}

function Workspace({ agent, onUpdate }: { agent: Agent; onUpdate: (agent: Agent) => void }) {
  const [editingModel, setEditingModel] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [profiles, setProfiles] = useState(false)
  const [files, setFiles] = useState(false)
  const [computer, setComputer] = useState<Computer>({ status: 'stopped', ownerControl: false })
  const [runs, setRuns] = useState<Run[]>([])
  const [prompt, setPrompt] = useState('')
  const [tab, setTab] = useState<'desktop' | 'terminal'>('desktop')
  const [lease, setLease] = useState<Lease>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')
  const running = runs.find(activeRun)
  const base = '/agents/' + agent.id
  const bottom = useRef<HTMLDivElement>(null)
  const previousCount = useRef(0)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const update = async () => {
      const [state, history] = await Promise.allSettled([api<Computer>(base + '/computer'), api<Run[]>(base + '/runs')])
      if (stopped) return
      if (state.status === 'fulfilled') setComputer(state.value)
      if (history.status === 'fulfilled') setRuns(history.value)
      timer = setTimeout(update, 950)
    }
    update()
    return () => { stopped = true; clearTimeout(timer) }
  }, [base])
  useEffect(() => {
    if (!lease) return
    const release = () => fetch('/api' + base + '/release', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: lease.key }), keepalive: true,
    }).catch(() => {})
    const timeout = setTimeout(() => { setLease(undefined); setTab('desktop') }, lease.until - Date.now())
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      clearTimeout(timeout)
      void release()
    }
  }, [base, lease])
  useEffect(() => {
    if (runs.length > previousCount.current) bottom.current?.scrollIntoView({ block: 'nearest' })
    previousCount.current = runs.length
  }, [runs.length])

  async function action(label: string, task: () => Promise<void>) {
    setPending(label)
    setError('')
    try { await task() }
    catch (failure) { setError((failure as Error).message) }
    finally { setPending('') }
  }
  function lifecycle(actionName: string) {
    action(actionName, async () => {
      setComputer(await api<Computer>(base + '/computer', { action: actionName }))
    })
  }
  async function takeOver(next: 'desktop' | 'terminal') {
    if (lease) { setTab(next); return }
    await action('takeover', async () => {
      if (running) {
        await api(base + '/runs/' + running.id + '/cancel', {})
        for (let attempt = 0; attempt < 35; attempt++) {
          const history = await api<Run[]>(base + '/runs')
          if (!history.some(activeRun)) break
          await new Promise(resolve => setTimeout(resolve, 800))
        }
      }
      setLease(await api<Lease>(base + '/takeover', {}))
      setTab(next)
    })
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!prompt.trim()) return
    await action('prompt', async () => {
      await api(base + '/runs', { prompt })
      setPrompt('')
      setRuns(await api<Run[]>(base + '/runs'))
    })
  }
  const online = computer.status === 'running'
  return <div className="workspace">
    <header className="workspace-header">
      <div><div className="breadcrumb">Agents / Workspace</div><h1>{agent.name}</h1><p>{agent.model}</p></div>
      <div className="actions">
        <button disabled={!online} onClick={() => setFiles(true)}>Files</button>
        <button onClick={() => setEditingModel(true)}>Model</button>
        <span className={'status ' + computer.status} role="status"><i />{computer.status}</span>
        {computer.status === 'stopped' ? <button className="primary" disabled={!!pending} onClick={() => lifecycle('start')}>Start computer</button>
          : <><button disabled={!!pending || !!running || computer.ownerControl} onClick={() => lifecycle('restart')}>Restart</button><button disabled={!!pending || !!running || computer.ownerControl} onClick={() => lifecycle('stop')}>Stop</button></>}
      </div>
    </header>
    {profiles && <BrowserProfiles agent={agent} canSwitch={computer.status === 'stopped' && !running} close={() => setProfiles(false)} />}
    {files && <Files agentId={agent.id} close={() => setFiles(false)} request={api} />}
    {editingModel && <EditModel agent={agent} close={() => setEditingModel(false)} saved={updated => { onUpdate(updated); setEditingModel(false) }} />}
    {error && <div className="problem" role="alert">{error}</div>}
    <div className="panes">
      <section className="panel conversation" aria-label="Conversation">
        <div className="panel-title"><h2>Conversation</h2>{running && <span className="chip">{running.cancel_requested ? 'Cancelling…' : running.status}</span>}</div>
        <div className="history" aria-live="polite">
          {!runs.length && <div className="conversation-empty"><span className="prompt-glyph">&gt;_</span><h3>Give {agent.name} a task</h3><p>Ask your agent to research a page, use its desktop, or save a file to the workspace.</p></div>}
          {runs.map(run => <article className="run" key={run.id}>
            <div className="message user"><span>You</span><p>{run.prompt}</p></div>
            <div className="message response"><span>{agent.name} <small>{run.profile !== 'Default' ? run.profile + ' · ' : ''}{run.status}</small></span>
              {run.activity.length > 0 && <details><summary>{run.activity.length} tool {run.activity.length === 1 ? 'call' : 'calls'}</summary><p>{run.activity.join(' → ')}</p></details>}
              <p>{run.output || (activeRun(run) ? 'Working…' : '')}</p>{run.error && <p className="error">{run.error}</p>}
            </div>
          </article>)}
          <div ref={bottom} />
        </div>
        <form className="composer" onSubmit={submit}>
          <label className="visually-hidden" htmlFor="prompt">Message {agent.name}</label>
          <textarea id="prompt" rows={3} placeholder={'Message ' + agent.name + '…'} value={prompt} maxLength={10000} onChange={event => setPrompt(event.target.value)} />
          <div className="actions">
            {running ? <button type="button" disabled={!!pending || running.cancel_requested} onClick={() => action('cancel', async () => { await api(base + '/runs/' + running.id + '/cancel', {}) })}>Cancel run</button>
              : <button className="primary" disabled={!online || !!pending || computer.ownerControl || !prompt.trim()}>Send task</button>}
          </div>
        </form>
      </section>
      <section className={'panel desktop' + (expanded ? ' desktop-expanded' : '')} aria-label="Agent computer">
        <div className="panel-title desktop-title">
          <div className="tabs" aria-label="Computer panels">
            <button className={tab === 'desktop' ? 'active' : ''} onClick={() => setTab('desktop')}>Live desktop</button>
            <button className={tab === 'terminal' ? 'active' : ''} disabled={!online || !!pending || !!running || (computer.ownerControl && !lease)} onClick={() => takeOver('terminal')}>Terminal</button>
          </div>
          {lease
            ? <button onClick={() => action('release', async () => { await api(base + '/release', { key: lease.key }); setLease(undefined); setTab('desktop') })} disabled={!!pending}>Release control</button>
            : <button onClick={() => takeOver('desktop')} disabled={!online || !!pending || computer.ownerControl}>{running ? 'Cancel and take over' : 'Take over'}</button>}
        </div>
        {online && (lease || !computer.ownerControl)
          ? (tab === 'terminal' && lease ? <Shell agent={agent} lease={lease} /> : <Desktop key={lease?.key ?? 'watch'} agent={agent} lease={lease} />)
          : <div className="screen offline">
            <img src="/brand/port-mascot.png" alt="" />
            <h3>{computer.ownerControl ? 'Private takeover active' : computer.status === 'starting' ? 'Starting desktop' : 'Computer is offline'}</h3>
            <p>{computer.ownerControl ? 'Another session has keyboard and mouse control.' : computer.status === 'starting' ? 'Chromium and the desktop are getting ready.' : "Start the computer to open your agent’s Linux desktop."}</p>
          </div>}
        <div className="computer-footer"><span>{lease ? 'Keyboard and mouse enabled' : 'Watch only'}</span><span>XFCE · {agent.resolution} · Chromium</span>
          {!expanded && <button onClick={() => setProfiles(true)}>Browser profiles</button>}
          {(online || expanded) && <button className="mobile-only" onClick={() => setExpanded(value => !value)}>{expanded ? 'Exit expanded view' : 'Expand desktop'}</button>}
        </div>
      </section>
    </div>
  </div>
}

function App() {
  const [agents, setAgents] = useState<Agent[]>()
  const [manageKeys, setManageKeys] = useState(false)
  const [billing, setBilling] = useState(false)
  const [vault, setVault] = useState(false)
  const [automations, setAutomations] = useState(false)
  const [current, setCurrent] = useState('')
  const [create, setCreate] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const load = async () => {
    const list = await api<Agent[]>('/agents')
    setAgents(list)
    setCurrent(id => list.some(agent => agent.id === id) ? id : list[0]?.id ?? '')
  }
  useEffect(() => { load().catch(error => { if (error.message !== 'Sign in required') setError(error.message) }) }, [])
  const agent = agents?.find(item => item.id === current)
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      await api('/login', Object.fromEntries(new FormData(event.currentTarget)))
      await load()
    } catch (failure) { setError((failure as Error).message) }
    finally { setLoading(false) }
  }
  async function passkeyLogin() {
    setError('')
    setLoading(true)
    try {
      const { options, attempt } = await api<{ options: PublicKeyCredentialRequestOptionsJSON; attempt: string }>('/passkeys/auth/start', {})
      const response = await startAuthentication({ optionsJSON: options })
      await api('/passkeys/auth/finish', { response, attempt })
      await load()
    } catch (failure) { setError((failure as Error).message) }
    finally { setLoading(false) }
  }
  if (!agents) return <main className="login">
    <div className="login-card">
      <Brand />
      <img className="login-mascot" src="/brand/port-mascot.png" alt="Port, the OpenBorg octopus" />
      <h1>Sign in to OpenBorg</h1><p>Your agents. Their computers. Your infrastructure.</p>
      <form onSubmit={login}>
        <label>Owner password<input type="password" name="password" required autoComplete="current-password" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
        {browserSupportsWebAuthn() && <button type="button" disabled={loading} onClick={passkeyLogin}>Use a passkey</button>}
      </form>
    </div>
  </main>
  return <main className="app">
    <aside className="sidebar">
      <Brand />
      <div className="side-label"><h2>Agents</h2><button onClick={() => setCreate(true)} aria-label="Create agent">+</button></div>
      <nav aria-label="Agents">{agents.map(agent => <button className={agent.id === current ? 'selected' : ''} aria-current={agent.id === current ? 'page' : undefined} key={agent.id} onClick={() => setCurrent(agent.id)}>
        <span className="avatar">{agent.name.slice(0, 2).toUpperCase()}</span>{agent.name}
      </button>)}</nav>
      <button className="automation-nav" onClick={() => setAutomations(true)}>Automations</button>
      <div className="account"><button onClick={() => setVault(true)}>Vault</button><button onClick={() => setBilling(true)}>Profile</button>{browserSupportsWebAuthn() && <button onClick={() => setManageKeys(true)}>Passkeys</button>}
      <button className="signout" onClick={async () => {
        try { await api('/logout', {}); setAgents(undefined); setError('') }
        catch (failure) { setError((failure as Error).message) }
      }}>Sign out</button></div>
    </aside>
    {error && <p className="error" role="alert">{error}</p>}
    {agent ? <Workspace key={agent.id} agent={agent} onUpdate={updated => setAgents(items => items?.map(item => item.id === updated.id ? updated : item))} /> : <div className="welcome">
      <img src="/brand/port-mascot.png" alt="" /><h1>Create your first agent</h1>
      <p>Give an agent its own Linux desktop, a browser, and a workspace.</p>
      <button className="primary" onClick={() => setCreate(true)}>Create agent</button>
    </div>}
    {automations && <Automations agents={agents} close={() => setAutomations(false)} request={api} />}
    {vault && <Vault close={() => setVault(false)} agents={agents} request={api} />}
    {billing && <Billing close={() => setBilling(false)} />}
    {manageKeys && <ManagePasskeys close={() => setManageKeys(false)} />}
    {create && <CreateAgent close={() => setCreate(false)} create={agent => { setAgents(items => [...(items ?? []), agent]); setCurrent(agent.id); setCreate(false) }} />}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
