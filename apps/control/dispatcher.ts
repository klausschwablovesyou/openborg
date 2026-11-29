import { setTimeout as sleep } from 'node:timers/promises'
import Anthropic from '@anthropic-ai/sdk'
import { runClaude, type ToolResult } from './claude.ts'
import { db, migrate } from './db.ts'
import { runtime, RuntimeError } from './runtime.ts'

type Run = { id: string; agent_id: string; prompt: string; model: string; instructions: string }
const active = new Map<string, Promise<void>>()
const shutdown = new AbortController()
const concurrency = 2
const terminate = () => shutdown.abort()
process.on('SIGTERM', terminate)
process.on('SIGINT', terminate)

async function execute(run: Run) {
  const base = '/agents/' + run.agent_id
  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, shutdown.signal, AbortSignal.timeout(300000)])
  let output = ''
  let saved = ''
  let key: string | undefined
  let status = 'completed'
  let error: string | undefined
  const timer = setInterval(async () => {
    try {
      const snapshot = output
      const state = snapshot === saved
        ? await db.query('SELECT cancel_requested FROM runs WHERE id = $1', [run.id])
        : await db.query("UPDATE runs SET output = $2 WHERE id = $1 AND status = 'running' RETURNING cancel_requested", [run.id, snapshot])
      saved = snapshot
      if (state.rows[0]?.cancel_requested) abort.abort()
    } catch {
      abort.abort()
    }
  }, 500)
  try {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY in the server environment to run Claude')
    const lease = await runtime<{ key: string }>(base + '/lease', 'POST', { mode: 'run' })
    key = lease.key
    const history = await db.query<{ prompt: string; output: string }>(`
      SELECT prompt, output FROM runs WHERE agent_id = $1 AND status = 'completed'
      ORDER BY created_at DESC LIMIT 8
    `, [run.agent_id])
    await runClaude({
      model: run.model, instructions: run.instructions, signal,
      history: [...history.rows.reverse().flatMap(record => [
        { role: 'user' as const, content: record.prompt },
        { role: 'assistant' as const, content: record.output || '(No response)' },
      ]), { role: 'user', content: run.prompt }],
      output: delta => { output += delta },
      tool: async (name, input) => {
        signal.throwIfAborted()
        await db.query('UPDATE runs SET activity = array_append(activity, $2) WHERE id = $1', [run.id, name])
        try {
          const result = await runtime<ToolResult>(base + '/tools/' + key, 'POST', { ...input, name })
          signal.throwIfAborted()
          return result
        } catch (failure) {
          signal.throwIfAborted()
          if (failure instanceof RuntimeError && failure.status === 400) return { text: 'Tool input was rejected' }
          throw failure
        }
      },
    })
  } catch (failure) {
    if (shutdown.signal.aborted) {
      status = 'interrupted'
      error = 'The dispatcher stopped during this task. Review the workspace before retrying.'
    } else if (abort.signal.aborted) {
      status = 'cancelled'
    } else {
      status = 'failed'
      error = signal.aborted ? 'The task timed out'
        : failure instanceof Anthropic.APIError ? 'Claude API request failed' + (failure.status ? ' (HTTP ' + failure.status + ')' : '')
        : failure instanceof RuntimeError ? failure.message
        : failure instanceof Error && /^(Set ANTHROPIC|Claude reached)/.test(failure.message) ? failure.message
        : 'The task could not complete'
    }
  } finally {
    clearInterval(timer)
    if (key) await runtime(base + '/lease/' + key, 'DELETE').catch(() => {})
    await db.query(`
      UPDATE runs SET output = $2, status = CASE
        WHEN cancel_requested AND $3::text <> 'interrupted' THEN 'cancelled' ELSE $3 END,
        error = CASE WHEN cancel_requested THEN NULL ELSE $4 END, finished_at = now()
      WHERE id = $1
    `, [run.id, output, status, error ?? null])
  }
}

await migrate()
const lock = await db.connect()
try {
  const hold = await lock.query('SELECT pg_try_advisory_lock(4107201) AS held')
  if (!hold.rows[0].held) throw new Error('Another dispatcher is active')
  lock.on('error', terminate)
  await db.query(`
    UPDATE runs SET status = 'interrupted', finished_at = now(),
      error = 'Previous execution was interrupted. Review the workspace before retrying.'
    WHERE status = 'running'
  `)
  while (!shutdown.signal.aborted) {
    try {
      while (active.size < concurrency && !shutdown.signal.aborted) {
        const next = await db.query<Run>(`
          WITH next AS (
            SELECT id FROM runs WHERE status = 'queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
          ), claimed AS (
            UPDATE runs SET status = 'running' FROM next WHERE runs.id = next.id RETURNING runs.*
          )
          SELECT claimed.id, claimed.agent_id, claimed.prompt, agents.model, agents.instructions
          FROM claimed JOIN agents ON agents.id = claimed.agent_id
        `)
        const run = next.rows[0]
        if (!run) break
        active.set(run.id, execute(run).catch(() => {
          console.error('Run state could not be saved')
          terminate()
          process.exitCode = 1
        }).finally(() => active.delete(run.id)))
      }
    } catch {
      console.error('Run queue unavailable')
    }
    await sleep(400, undefined, { signal: shutdown.signal }).catch(() => {})
  }
  await Promise.allSettled(active.values())
} finally {
  lock.release()
  await db.end()
}
