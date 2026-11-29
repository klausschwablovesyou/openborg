import { z } from 'zod'

export const maxWorkspaceBytes = 4 * 1024 * 1024
export const maxWorkspaceRequest = Math.ceil(maxWorkspaceBytes * 4 / 3) + 1024
export const workspaceName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,127}$/, 'Use letters, numbers, spaces, dots, underscores, or hyphens in the filename')
export const workspaceUpload = z.object({ name: workspaceName, data: z.base64().max(maxWorkspaceRequest) })
