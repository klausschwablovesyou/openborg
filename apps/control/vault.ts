import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { db } from './db.ts'
import { RuntimeError } from './runtime.ts'
import { credentialKinds, seal, unseal, vaultKey, type CredentialKind } from './vault-crypto.ts'
import { githubApp, githubRead, githubRequest, validateGitHubKey } from './github.ts'

const idSchema = z.uuid()
const key = vaultKey()

function requireKey() {
  if (!key) throw new RuntimeError(503, 'Set OPENBORG_VAULT_KEY on the server to enable the vault')
  return key
}

async function audit(client: Pool | PoolClient, action: string, credentialId: string, agentId?: string, detail?: string) {
  await client.query('INSERT INTO vault_audit (action, credential_id, agent_id, detail) VALUES ($1,$2,$3,$4)',
    [action, credentialId, agentId ?? null, detail ?? null])
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export function vault(app: FastifyInstance) {
  app.get('/api/vault', async () => {
    if (!key) return { enabled: false, credentials: [], audit: [] }
    const [credentials, events] = await Promise.all([
      db.query(`
        SELECT c.id, c.name, c.kind, c.metadata, c.revoked_at,
          ARRAY(SELECT agent_id FROM vault_grants WHERE credential_id = c.id) AS grants
        FROM vault_credentials c ORDER BY c.created_at DESC
      `),
      db.query('SELECT a.id, a.action, a.created_at, a.detail, c.name, g.name AS agent FROM vault_audit a JOIN vault_credentials c ON c.id = a.credential_id LEFT JOIN agents g ON g.id = a.agent_id ORDER BY a.id DESC LIMIT 50'),
    ])
    return { enabled: true, credentials: credentials.rows, audit: events.rows }
  })
  app.post('/api/vault', async (request, reply) => {
    const encryption = requireKey()
    const { name, kind, value, connection } = z.object({
      name: z.string().trim().min(1).max(80),
      kind: z.enum(credentialKinds),
      value: z.string().min(1).max(12000).optional(),
      connection: githubApp.optional(),
    }).parse(request.body)
    if (kind === 'github_app' && !connection || kind !== 'github_app' && !value) throw new RuntimeError(400, 'Fill in the credential fields')
    if (connection && kind === 'github_app') {
      try { validateGitHubKey(connection.privateKey) }
      catch { throw new RuntimeError(400, 'Enter a valid GitHub App RSA private key') }
    }
    const id = randomUUID()
    const github = kind === 'github_app' ? connection : undefined
    await transaction(async client => {
      await client.query('INSERT INTO vault_credentials (id, name, kind, sealed, metadata) VALUES ($1,$2,$3,$4,$5)', [
        id, name, kind, seal(encryption, id, kind, github ? JSON.stringify(github) : value!),
        github ? { repositories: github.repositories } : {},
      ])
      await audit(client, 'created', id)
    })
    return reply.code(201).send({ id, name, kind })
  })
  app.post<{ Params: { id: string } }>('/api/vault/:id/grants', async request => {
    requireKey()
    const id = idSchema.parse(request.params.id)
    const { agent, allow } = z.object({ agent: z.uuid(), allow: z.boolean() }).parse(request.body)
    return transaction(async client => {
      const found = await client.query('SELECT id FROM vault_credentials WHERE id = $1 AND revoked_at IS NULL FOR UPDATE', [id])
      if (!found.rowCount) throw new RuntimeError(404, 'Credential unavailable')
      const target = await client.query('SELECT id FROM agents WHERE id = $1', [agent])
      if (!target.rowCount) throw new RuntimeError(404, 'Agent not found')
      const change = allow
        ? await client.query('INSERT INTO vault_grants VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, agent])
        : await client.query('DELETE FROM vault_grants WHERE credential_id = $1 AND agent_id = $2', [id, agent])
      if (change.rowCount) await audit(client, allow ? 'granted' : 'grant_revoked', id, agent)
      return { allowed: allow }
    })
  })
  app.post<{ Params: { id: string } }>('/api/vault/:id/revoke', async request => {
    requireKey()
    const id = idSchema.parse(request.params.id)
    return transaction(async client => {
      const change = await client.query('UPDATE vault_credentials SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id])
      if (change.rowCount) {
        await client.query('DELETE FROM vault_grants WHERE credential_id = $1', [id])
        await audit(client, 'revoked', id)
      }
      return { revoked: true }
    })
  })
}

export async function githubConnections(agent: string) {
  if (!key) return []
  const { rows } = await db.query<{ id: string; name: string; metadata: { repositories: string[] } }>(`
    SELECT c.id, c.name, c.metadata
    FROM vault_credentials c JOIN vault_grants g ON g.credential_id = c.id
    WHERE c.kind = 'github_app' AND c.revoked_at IS NULL AND g.agent_id = $1
  `, [agent])
  return rows.map(row => ({ id: row.id, name: row.name, repositories: row.metadata.repositories }))
}

export async function useGitHub(agent: string, input: unknown, signal: AbortSignal) {
  const args = githubRequest.safeParse(input)
  if (!key || !args.success) return { text: 'GitHub requires a granted connection, repository, and read operation' }
  const request = args.data
  const { rows } = await db.query<{ kind: CredentialKind; sealed: Buffer; allowed: boolean; revoked_at: Date | null }>(`
    SELECT c.kind, c.sealed, c.revoked_at, (g.agent_id IS NOT NULL) AS allowed FROM vault_credentials c
    LEFT JOIN vault_grants g ON g.credential_id = c.id AND g.agent_id = $2
    WHERE c.id = $1
  `, [request.connection, agent])
  const item = rows[0]
  if (!item) return { text: 'GitHub connection unavailable' }
  const detail = request.operation + ' ' + request.repository
  if (!item.allowed || item.revoked_at || item.kind !== 'github_app') {
    await audit(db, 'denied', request.connection, agent, detail)
    return { text: 'GitHub connection unavailable' }
  }
  try {
    const connection = githubApp.parse(JSON.parse(unseal(key, request.connection, item.kind, item.sealed)))
    if (!connection.repositories.includes(request.repository)) {
      await audit(db, 'denied', request.connection, agent, detail)
      return { text: 'Repository outside the connection grant' }
    }
    const text = await githubRead(connection, request, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
    await audit(db, 'used', request.connection, agent, detail)
    return { text }
  } catch {
    await audit(db, 'failed', request.connection, agent, detail)
    return { text: 'GitHub request failed. Check the installation and its permissions.' }
  }
}
