import { useEffect, useRef, useState, type FormEvent } from 'react'

export function Files({ agentId, close, request }: {
  agentId: string; close: () => void; request: <T>(path: string, data?: unknown) => Promise<T>
}) {
  const path = '/agents/' + agentId + '/files'
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<string[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function refresh() {
    setFiles((await request<{ files: string[] }>(path)).files)
  }
  useEffect(() => {
    dialog.current?.showModal()
    refresh().catch(failure => setError(failure.message))
  }, [agentId])

  async function upload(event: FormEvent) {
    event.preventDefault()
    const file = input.current?.files?.[0]
    if (!file) return
    setError('')
    setStatus('')
    if (file.size > 4 * 1024 * 1024) { setError('Choose a file up to 4 MiB.'); return }
    setBusy(true)
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
        reader.onerror = () => reject(new Error('Could not read the selected file'))
        reader.readAsDataURL(file)
      })
      await request(path, { name: file.name, data })
      if (input.current) input.current.value = ''
      setStatus(file.name + ' uploaded.')
      await refresh()
    } catch (failure) {
      setError((failure as Error).message)
    } finally { setBusy(false) }
  }

  return <dialog className="billing" ref={dialog} onCancel={close} aria-labelledby="files-title">
    <div className="create-form">
      <div className="key-row"><h2 id="files-title">Workspace files</h2><button onClick={close}>Close</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {files ? <>
        <form className="vault-form" onSubmit={upload}>
          <label>File to upload<input ref={input} type="file" required disabled={busy} /></label>
          <div className="actions"><button className="primary" disabled={busy}>Upload file</button></div>
        </form>
        {files.length ? <ul className="vault-records">
          {files.map(name => <li className="key-row" key={name}>
            <span>{name}</span><a href={'/api' + path + '/' + encodeURIComponent(name)} download={name} aria-label={'Download ' + name}>Download</a>
          </li>)}
        </ul> : <p>The workspace has no files at its top level.</p>}
      </> : !error && <p role="status">Loading files…</p>}
    </div>
  </dialog>
}
