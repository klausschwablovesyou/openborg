import { db } from './db.ts'
import { auditSlack, grantedSlack } from './vault.ts'
import { SlackRateLimit, SlackRejected, slackNotify } from './slack.ts'

export async function deliverNotification(signal: AbortSignal) {
  if (signal.aborted) return
  const { rows: [notice] } = await db.query<{
    run_id: string; agent_id: string; credential_id: string; channel: string; attempts: number
    status: string; automation: string; agent: string
  }>(`
    WITH next AS (
      SELECT n.run_id FROM notification_outbox n JOIN runs r ON r.id = n.run_id JOIN agents g ON g.id = r.agent_id
      WHERE n.state = 'pending' AND n.available_at <= now() AND g.halt_state = 'enabled'
      ORDER BY n.available_at FOR UPDATE OF n SKIP LOCKED LIMIT 1
    ), claimed AS (
      UPDATE notification_outbox n SET state = 'sending', attempts = n.attempts + 1
      FROM next WHERE n.run_id = next.run_id RETURNING n.*
    )
    SELECT c.run_id,c.credential_id,c.channel,c.attempts,r.agent_id,r.status,a.name AS automation,g.name AS agent
    FROM claimed c JOIN runs r ON r.id=c.run_id JOIN automations a ON a.id=r.automation_id JOIN agents g ON g.id=r.agent_id
  `)
  if (!notice) return

  const finish = (state: string, error: string | null = null, retry = 0) => db.query(`
    UPDATE notification_outbox SET state=$2,error=$3,available_at=now()+$4::int*interval '1 second'
    WHERE run_id=$1 AND state='sending'
  `, [notice.run_id, state, error, retry])

  let authorized
  try { authorized = await grantedSlack(notice.credential_id, notice.agent_id, notice.channel, 'notification') }
  catch { await finish('failed', 'Could not open the Slack credential'); return }
  if (!authorized) { await finish('failed', 'Slack grant no longer available'); return }

  try {
    const message = 'OpenBorg: ' + notice.automation + ' (' + notice.agent + ') ' + notice.status + '.'
    await slackNotify(authorized, notice.channel, message, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
  } catch (failure) {
    if (failure instanceof SlackRateLimit && notice.attempts < 3) return finish('pending', 'Waiting for Slack rate limit', failure.seconds)
    if (failure instanceof SlackRejected || failure instanceof SlackRateLimit) await finish('failed', failure.message)
    else await finish('uncertain', 'Slack did not confirm delivery')
    await auditSlack('failed', notice.credential_id, notice.agent_id, notice.channel, 'notification')
    return
  }
  await finish('sent')
  await auditSlack('used', notice.credential_id, notice.agent_id, notice.channel, 'notification')
}
