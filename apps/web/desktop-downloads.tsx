import { useEffect, useRef, useState } from 'react'
import type { DesktopDownloads } from '../control/desktop-downloads.ts'

export function DownloadDesktop({ close, request }: {
  close: () => void; request: <T>(path: string) => Promise<T>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [release, setRelease] = useState<DesktopDownloads>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    dialog.current?.showModal()
    let stopped = false
    request<DesktopDownloads>('/desktop-downloads').then(result => {
      if (!stopped) setRelease(result)
    }).catch(() => { if (!stopped) setFailed(true) })
    return () => { stopped = true }
  }, [request])

  return <dialog className="billing" ref={dialog} onCancel={close} aria-labelledby="download-title">
    <div className="create-form">
      <div className="key-row"><h2 id="download-title">Desktop app</h2><button onClick={close}>Close</button></div>
      {release ? <>
        <p>{release.version}{release.preview ? ' preview' : ''}</p>
        <ul className="vault-records">
          {release.installers.map(installer => <li key={installer.name} className="key-row">
            <a href={installer.url} target="_blank" rel="noreferrer">{installer.label}</a>
            <span>{installer.name.split('.').at(-1)}</span>
          </li>)}
        </ul>
        <p><a href={release.checksumsUrl} target="_blank" rel="noreferrer">Checksums</a> · <a href={release.releaseUrl} target="_blank" rel="noreferrer">Release notes</a></p>
      </> : failed ? <p role="alert">Could not load the installers. <a href="https://github.com/ktamas77/openborg/releases" target="_blank" rel="noreferrer">Open GitHub Releases</a></p> : <p role="status">Loading downloads…</p>}
    </div>
  </dialog>
}
