import { z } from 'zod'
import { dopplerReference, resolveDoppler, type DopplerReference } from './doppler.ts'
import { openbaoReference, resolveOpenBao, type OpenBaoReference } from './openbao.ts'

export const externalSecret = z.union([
  z.object({ doppler: dopplerReference, openbao: z.undefined().optional() }),
  z.object({ openbao: openbaoReference, doppler: z.undefined().optional() }),
])

type SecretSource = { doppler?: DopplerReference; openbao?: OpenBaoReference }

export function secretSource(reference: SecretSource) {
  return reference.openbao ? 'openbao' : reference.doppler ? 'doppler' : 'vault'
}

export async function resolveExternalSecret(reference: SecretSource, signal: AbortSignal, send = fetch) {
  if (reference.openbao) return resolveOpenBao(reference.openbao, signal, send)
  if (reference.doppler) return resolveDoppler(reference.doppler, signal, send)
}
