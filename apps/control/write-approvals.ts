import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { db } from './db.ts'
import { GoogleWriteRejected, sheetsUpdateRequest, updateSheetValues } from './google.ts'
import { sendApprovedSlackMessage, slackRequest, SlackRateLimit, SlackRejected } from './slack.ts'
import { auditSheets, auditSlack, grantedSheets, grantedSlack } from './vault.ts'

export const approvalKind = z.enum(['slack', 'sheets'])
export const approvalTables = {
  slack: { table: 'slack_approvals', target: 'channel', content: 'message' },
  sheets: { table: 'sheets_approvals', target: 'resource', content: 'cells' },
} as const
type ApprovalKind = z.infer<typeof approvalKind>

async function approvedWrite<T>(
  kind: ApprovalKind, run: string, connection: string, destination: string, content: string,
  signal: AbortSignal, grant: () => Promise<T | undefined>,
  write: (value: T, signal: AbortSignal) => Promise<void>, audit: (outcome: string) => Promise<void>,
) {
  const { table, target, content: field } = approvalTables[kind]
  const label = kind === 'slack' ? 'Slack message' : 'Google Sheets update'
  if (!await grant()) return { text: label + ' permission is unavailable.' }
  signal.throwIfAborted()
  // shortcut: one proposal per connector per run, use ordered operation IDs for larger workflows.
  const inserted = await db.query(`
    INSERT INTO ${table} (run_id,credential_id,${target},${field},expires_at,status)
    SELECT id,$2,$3,$4,clock_timestamp()+interval '90 seconds','pending'
    FROM runs WHERE id=$1 AND status='running' AND NOT cancel_requested
      AND NOT EXISTS (SELECT 1 FROM slack_approvals s WHERE s.run_id=$1 AND s.status='uncertain')
      AND NOT EXISTS (SELECT 1 FROM sheets_approvals w WHERE w.run_id=$1 AND w.status='uncertain')
    ON CONFLICT (run_id) DO NOTHING
  `, [run, connection, destination, content])
  if (!inserted.rowCount) return { text: 'This run cannot request another ' + label + '.' }

  for (;;) {
    signal.throwIfAborted()
    const { rows: [approval] } = await db.query<{ status: string; expired: boolean }>(
      `SELECT status, expires_at <= clock_timestamp() AS expired FROM ${table} WHERE run_id=$1`, [run],
    )
    if (approval.status === 'denied') return { text: 'The owner denied this ' + label + '.' }
    if (approval.expired || approval.status === 'expired') {
      await db.query(`UPDATE ${table} SET status='expired' WHERE run_id=$1 AND status IN ('pending','allowed')`, [run])
      return { text: label + ' approval expired. No write was sent.' }
    }
    if (approval.status === 'allowed') break
    await sleep(500, undefined, { signal })
  }

  const allowed = await grant()
  if (!allowed) {
    await db.query(`UPDATE ${table} SET status='failed' WHERE run_id=$1 AND status='allowed'`, [run])
    return { text: label + ' permission is no longer available.' }
  }
  signal.throwIfAborted()
  const claim = await db.query(`
    WITH active AS (SELECT id FROM runs WHERE id=$1 AND status='running' AND NOT cancel_requested FOR UPDATE)
    UPDATE ${table} SET status='sending' FROM active WHERE run_id=active.id
      AND status='allowed' AND expires_at > clock_timestamp()
  `, [run])
  if (!claim.rowCount) return { text: label + ' approval is no longer active.' }
  let result = 'sent'
  try {
    await write(allowed, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
  } catch (failure) {
    result = failure instanceof SlackRejected || failure instanceof SlackRateLimit || failure instanceof GoogleWriteRejected
      ? 'failed' : 'uncertain'
  }
  await db.query(`UPDATE ${table} SET status=$2 WHERE run_id=$1 AND status='sending'`, [run, result])
  await audit(result === 'sent' ? 'used' : result)
  if (result === 'sent') return { text: kind === 'slack' ? 'Slack confirmed delivery.' : 'Google Sheets confirmed the update.' }
  if (result === 'failed') return { text: label + ' was not accepted.' }
  return { text: label + ' was not confirmed. Ask the owner to check the destination before retrying.' }
}

const slackProposal = slackRequest.extend({ text: z.string().trim().min(1).max(1000).refine(text => !text.includes('\0')) })

export async function proposeSlackMessage(run: string, agent: string, input: unknown, signal: AbortSignal) {
  const parsed = slackProposal.safeParse(input)
  if (!parsed.success) return { text: 'Provide a Slack connection, an allowed channel, and a short message.' }
  const { connection, channel, text } = parsed.data
  return approvedWrite('slack', run, connection, channel, text, signal,
    () => grantedSlack(connection, agent, channel, 'message'),
    (allowed, limit) => sendApprovedSlackMessage(allowed, channel, text, limit),
    outcome => auditSlack(outcome, connection, agent, channel, 'message'))
}

export async function proposeSheetUpdate(run: string, agent: string, input: unknown, signal: AbortSignal) {
  const parsed = sheetsUpdateRequest.safeParse(input)
  if (!parsed.success) return { text: 'Use a granted spreadsheet and named range. Provide rectangular rows of values that fit the range.' }
  const { connection, resource, rows } = parsed.data
  return approvedWrite('sheets', run, connection, resource, JSON.stringify(rows), signal,
    () => grantedSheets(connection, agent, resource),
    (allowed, limit) => updateSheetValues(allowed, parsed.data, limit),
    outcome => auditSheets(outcome, connection, agent, resource))
}

export async function recoverApprovals(run?: string) {
  for (const { table } of Object.values(approvalTables)) await db.query(`
    UPDATE ${table} SET status=CASE WHEN status='sending' THEN 'uncertain' ELSE 'expired' END
    WHERE status IN ('pending','allowed','sending')${run ? ' AND run_id=$1' : ''}
  `, run ? [run] : [])
}
