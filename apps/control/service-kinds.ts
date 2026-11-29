import { cloudKinds, cloudServices, isCloudKind } from './cloud-kinds.ts'
import { googleKinds, googleServices, isGoogleKind } from './google-kinds.ts'

export const serviceKinds = [...cloudKinds, ...googleKinds] as const
export type ServiceKind = typeof serviceKinds[number]
export const services = { ...cloudServices, ...googleServices }

export function isServiceKind(kind: string): kind is ServiceKind {
  return isCloudKind(kind) || isGoogleKind(kind)
}
