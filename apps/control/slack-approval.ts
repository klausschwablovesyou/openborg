import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { db } from './db.ts'
import { sendApprovedSlackMessage, slackRequest, SlackRateLimit, SlackRejected } from './slack.ts'
import { auditSlack, grantedSlack } from './vault.ts'

const proposal = slackRequest.extend({ text: z.string().trim().min(1).max(1000).refine(text => !text.includes('\0')) })

export async function proposeSlackMessage(run: string, agent: string, input: unknown, signal: AbortSignal) {
  const parsed = proposal.safeParse(input)
  if (!parsed.success) return { text: 'Provide a Slack connection, an allowed channel, and a short message.' }
  const { connection, channel, text } = parsed.data
  if (!await grantedSlack(connection, agent, channel, 'message')) return { text: 'Slack message permission is unavailable.' }
  signal.throwIfAborted()
  // shortcut: one proposal per run, extend to ordered operation IDs when a workflow needs multiple writes.
  const inserted = await db.query(`
    INSERT INTO slack_approvals (run_id,credential_id,channel,message,expires_at,status)
    SELECT id,$2,$3,$4,clock_timestamp()+interval '90 seconds','pending'
    FROM runs WHERE id=$1 AND status='running' AND NOT cancel_requested
    ON CONFLICT (run_id) DO NOTHING
  `, [run, connection, channel, text])
  if (!inserted.rowCount) return { text: 'This run cannot request another Slack message.' }

  for (;;) {
    signal.throwIfAborted()
    const { rows: [approval] } = await db.query<{ status: string; expired: boolean }>(
      'SELECT status, expires_at <= clock_timestamp() AS expired FROM slack_approvals WHERE run_id=$1', [run],
    )
    if (approval.status === 'denied') return { text: 'The owner denied this Slack message.' }
    if (approval.expired || approval.status === 'expired') {
      await db.query("UPDATE slack_approvals SET status='expired' WHERE run_id=$1 AND status IN ('pending','allowed')", [run])
      return { text: 'Slack approval expired. The message was not sent.' }
    }
    if (approval.status === 'allowed') break
    await sleep(500, undefined, { signal })
  }

  const allowed = await grantedSlack(connection, agent, channel, 'message')
  if (!allowed) {
    await db.query("UPDATE slack_approvals SET status='failed' WHERE run_id=$1 AND status='allowed'", [run])
    return { text: 'Slack message permission is no longer available.' }
  }
  signal.throwIfAborted()
  const claim = await db.query(`
    WITH active AS (SELECT id FROM runs WHERE id=$1 AND status='running' AND NOT cancel_requested FOR UPDATE)
    UPDATE slack_approvals SET status='sending' FROM active WHERE run_id=active.id
      AND status='allowed' AND expires_at > clock_timestamp()
  `, [run])
  if (!claim.rowCount) return { text: 'Slack approval is no longer active.' }
  let result = 'sent'
  try {
    await sendApprovedSlackMessage(allowed, channel, text, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
  } catch (failure) {
    result = failure instanceof SlackRejected || failure instanceof SlackRateLimit ? 'failed' : 'uncertain'
  }
  await db.query("UPDATE slack_approvals SET status=$2 WHERE run_id=$1 AND status='sending'", [run, result])
  await auditSlack(result === 'sent' ? 'used' : result, connection, agent, channel, 'message')
  return { text: result === 'sent' ? 'Slack confirmed delivery.' : result === 'failed'
    ? 'Slack declined the message.' : 'Slack did not confirm delivery. Ask the owner to check Slack before retrying.' }
}
