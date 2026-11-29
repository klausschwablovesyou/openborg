import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { db } from './db.ts'

const body = z.object({ attempt: z.uuid(), response: z.object({ id: z.string().min(1).max(1400) }).passthrough() })

export function passkeys(
  app: FastifyInstance,
  origin: string,
  ownerSession: (header?: string) => string | undefined,
  signIn: (reply: FastifyReply) => Promise<unknown>,
) {
  const rpID = new URL(origin).hostname
  const ownerId = new TextEncoder().encode('openborg-owner')
  const rp = { expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true }

  async function challenge(guard: string, value: string) {
    const id = randomUUID()
    await db.query('DELETE FROM passkey_challenges WHERE expires_at <= now()')
    await db.query("INSERT INTO passkey_challenges VALUES ($1,$2,$3,now() + interval '4 minutes')", [id, guard, value])
    return id
  }
  async function consume(id: string, guard: string) {
    const result = await db.query<{ challenge: string }>(
      'DELETE FROM passkey_challenges WHERE id = $1 AND guard = $2 AND expires_at > now() RETURNING challenge', [id, guard],
    )
    return result.rows[0]?.challenge
  }
  app.get('/api/passkeys', async () => {
    const result = await db.query('SELECT id, label, created_at FROM owner_passkeys ORDER BY created_at')
    return result.rows
  })
  app.post<{ Params: { id: string } }>('/api/passkeys/:id/remove', async (request, reply) => {
    const id = z.string().regex(/^[a-zA-Z0-9_-]{1,1400}$/).parse(request.params.id)
    await db.query('DELETE FROM owner_passkeys WHERE id = $1', [id])
    return reply.code(204).send()
  })
  app.post('/api/passkeys/register/start', async request => {
    const { rows } = await db.query<{ id: string }>('SELECT id FROM owner_passkeys')
    const options = await generateRegistrationOptions({
      rpName: 'OpenBorg', rpID, userID: ownerId, userName: 'owner', userDisplayName: 'OpenBorg owner',
      attestationType: 'none', excludeCredentials: rows,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
    return { options, attempt: await challenge('register:' + ownerSession(request.headers.cookie), options.challenge) }
  })
  app.post('/api/passkeys/register/finish', async (request, reply) => {
    const { attempt, response, label } = body.extend({ label: z.string().trim().min(1).max(60) }).parse(request.body)
    const expectedChallenge = await consume(attempt, 'register:' + ownerSession(request.headers.cookie))
    if (!expectedChallenge) return reply.code(400).send({ error: 'Passkey setup expired. Try again.' })
    try {
      const result = await verifyRegistrationResponse({ ...rp, expectedChallenge, response: response as unknown as RegistrationResponseJSON })
      if (!result.verified) return reply.code(400).send({ error: 'Passkey registration could not be verified' })
      const { credential } = result.registrationInfo
      await db.query(
        'INSERT INTO owner_passkeys (id, public_key, counter, transports, label) VALUES ($1,$2,$3,$4,$5)',
        [credential.id, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? [], label],
      )
      return reply.code(201).send({ id: credential.id })
    } catch {
      return reply.code(400).send({ error: 'Passkey registration could not be verified' })
    }
  })
  app.post('/api/passkeys/auth/start', async () => {
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' })
    return { options, attempt: await challenge('auth', options.challenge) }
  })
  app.post('/api/passkeys/auth/finish', async (request, reply) => {
    const { attempt, response } = body.parse(request.body)
    const expectedChallenge = await consume(attempt, 'auth')
    const { rows } = await db.query<{ id: string; public_key: Buffer; counter: string; transports: AuthenticatorTransport[] }>(
      'SELECT id, public_key, counter, transports FROM owner_passkeys WHERE id = $1', [response.id],
    )
    const denied = () => reply.code(401).send({ error: 'Passkey sign-in could not be verified' })
    if (!expectedChallenge || !rows[0]) return denied()
    try {
      const row = rows[0]
      const result = await verifyAuthenticationResponse({
        ...rp, expectedChallenge, response: response as unknown as AuthenticationResponseJSON,
        credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: Number(row.counter), transports: row.transports },
      })
      if (!result.verified) return denied()
      const update = await db.query('UPDATE owner_passkeys SET counter = $2 WHERE id = $1 AND counter = $3', [
        row.id, result.authenticationInfo.newCounter, row.counter,
      ])
      if (!update.rowCount) return denied()
      return signIn(reply)
    } catch {
      return denied()
    }
  })
}
