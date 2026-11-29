import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { db } from './db.ts'
import { googleConnection, googleScope, validGoogleResource } from './google.ts'
import { googleKinds, type GoogleKind } from './google-kinds.ts'
import { RuntimeError } from './runtime.ts'
import { storeGoogleConnection } from './vault.ts'
import { vaultKey } from './vault-crypto.ts'

export const googleCallback = '/api/vault/google/callback'
const browserToken = z.string().regex(/^[a-f0-9]{64}$/)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const randomToken = () => randomBytes(32).toString('hex')

export function googleAuthorization(app: FastifyInstance, origin: string, hashSession: (cookie?: string) => string | undefined) {
  const client = googleConnection.pick({ clientId: true, clientSecret: true }).safeParse({
    clientId: process.env.OPENBORG_GOOGLE_CLIENT_ID, clientSecret: process.env.OPENBORG_GOOGLE_CLIENT_SECRET,
  })
  const enabled = client.success && !!vaultKey()
  const redirectUri = origin + googleCallback
  const cookieOptions = '; Path=' + googleCallback + '; HttpOnly; SameSite=Lax' + (origin.startsWith('https:') ? '; Secure' : '')

  app.post('/api/vault/google/start', async (request, reply) => {
    const owner = hashSession(request.headers.cookie)
    if (!enabled || !owner) throw new RuntimeError(503, 'Set up the Google OAuth client and vault on the server')
    const { kind, name, resources, allowWrites } = googleConnection.pick({ resources: true, allowWrites: true }).extend({
      kind: z.enum(googleKinds), name: z.string().trim().min(1).max(80), allowModelProcessing: z.literal(true),
    }).parse(request.body)
    if (allowWrites && kind !== 'google_sheets') throw new RuntimeError(400, 'Writes are available only for Google Sheets')
    if (resources.some(resource => !validGoogleResource(kind, resource))) throw new RuntimeError(400, 'Check the resource IDs or ranges')
    const [state, guard, verifier] = [randomToken(), randomToken(), randomToken()]
    await db.query('DELETE FROM google_oauth_attempts WHERE expires_at <= now() OR session_hash=$1', [owner])
    await db.query(`
      INSERT INTO google_oauth_attempts (state_hash,guard_hash,session_hash,verifier,kind,name,resources,allow_writes,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '10 minutes')
    `, [digest(state), digest(guard), owner, verifier, kind, name, resources, allowWrites])
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({
      client_id: client.data.clientId, redirect_uri: redirectUri, response_type: 'code',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      access_type: 'offline', prompt: 'consent', scope: googleScope(kind, allowWrites), state,
    }).toString()
    return reply.header('Set-Cookie', 'openborg_google=' + guard + cookieOptions + '; Max-Age=600').send({ url: url.href })
  })

  app.get(googleCallback, async (request, reply) => {
    const query = z.object({ state: browserToken, code: z.string().min(1).max(4096).optional() }).safeParse(request.query)
    const guard = browserToken.safeParse(/(?:^|;\s*)openborg_google=([0-9a-f]{64})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1])
    if (!enabled || !query.success || !guard.success) return reply.redirect('/?vault=google-failed')
    const { rows: [attempt] } = await db.query<{ kind: GoogleKind; name: string; resources: string[]; verifier: string; session_hash: string; allow_writes: boolean }>(`
      DELETE FROM google_oauth_attempts a USING owner_sessions s
      WHERE a.state_hash=$1 AND a.guard_hash=$2 AND a.expires_at>now()
        AND s.token_hash=a.session_hash AND s.expires_at>now()
      RETURNING a.kind,a.name,a.resources,a.verifier,a.session_hash,a.allow_writes
    `, [digest(query.data.state), digest(guard.data)])
    if (!attempt) return reply.redirect('/?vault=google-failed')
    reply.header('Set-Cookie', 'openborg_google=' + cookieOptions + '; Max-Age=0')
    if (!query.data.code) return reply.redirect('/?vault=google-failed')
    try {
      const response = await fetch(process.env.GOOGLE_OAUTH_TOKEN_URL ?? 'https://oauth2.googleapis.com/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          code: query.data.code, grant_type: 'authorization_code', client_id: client.data.clientId,
          client_secret: client.data.clientSecret, redirect_uri: redirectUri, code_verifier: attempt.verifier,
        }),
      })
      if (!response.ok) return reply.redirect('/?vault=google-failed')
      const { refresh_token, scope } = z.object({
        refresh_token: z.string(), scope: z.string(),
      }).parse(await response.json())
      if (!scope.split(/\s+/).includes(googleScope(attempt.kind, attempt.allow_writes))) return reply.redirect('/?vault=google-failed')
      const refreshed = await db.query('SELECT 1 FROM owner_sessions WHERE token_hash=$1 AND expires_at>now()', [attempt.session_hash])
      if (!refreshed.rowCount) return reply.redirect('/?vault=google-failed')
      const connection = googleConnection.parse({ ...client.data, resources: attempt.resources, allowWrites: attempt.allow_writes, refreshToken: refresh_token })
      await storeGoogleConnection(attempt.kind, attempt.name, connection)
      return reply.redirect('/?vault=google-connected')
    } catch {
      return reply.redirect('/?vault=google-failed')
    }
  })
  return enabled
}
