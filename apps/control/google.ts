import { z } from 'zod'
import { googleServices, type GoogleKind } from './google-kinds.ts'

const opaqueId = /^[a-zA-Z0-9_-]{1,100}$/
const sheetRange = /^(?:[^!|\r\n]{1,100}!)?([A-Z]{1,3})([1-9][0-9]{0,6}):([A-Z]{1,3})([1-9][0-9]{0,6})$/
export const googleScope = (kind: GoogleKind, writes = false) => 'https://www.googleapis.com/auth/' +
  (kind === 'google_sheets' && writes ? 'spreadsheets' : googleServices[kind].scope)
const oauthTokenUrl = process.env.GOOGLE_OAUTH_TOKEN_URL ?? 'https://oauth2.googleapis.com/token'
const sheetsBase = process.env.GOOGLE_SHEETS_BASE_URL ?? 'https://sheets.googleapis.com/v4/spreadsheets/'
const cell = z.union([z.string().transform(value => value.slice(0, 250)), z.number(), z.boolean()])
const value = z.object({ value: z.string().max(150) })
const field = z.string().transform(text => text.slice(0, 300))

export const googleConnection = z.object({
  clientId: z.string().trim().regex(/^[a-zA-Z0-9_.-]{12,200}\.apps\.googleusercontent\.com$/),
  clientSecret: z.string().trim().min(8).max(500),
  allowWrites: z.boolean().default(false),
  refreshToken: z.string().trim().min(8).max(2500),
  resources: z.array(z.string().trim().min(1).max(240)).min(1).max(30).transform(items => [...new Set(items)]),
})
export type GoogleConnection = z.infer<typeof googleConnection>

export function validGoogleResource(kind: GoogleKind, resource: string) {
  switch (kind) {
    case 'google_analytics': return /^[1-9][0-9]{0,14}$/.test(resource)
    case 'google_adsense': return /^pub-[0-9]{16}$/.test(resource)
    case 'google_calendar': return resource === 'primary' || /^[a-zA-Z0-9_.+%-]{1,160}@[a-zA-Z0-9.-]{1,70}$/.test(resource)
    case 'google_search_console': {
      if (/^sc-domain:[a-zA-Z0-9.-]+$/.test(resource)) return true
      const url = URL.parse(resource)
      return !!url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hash && !url.search
    }
    case 'google_sheets': return !!boundedSheet(resource)
    default: return opaqueId.test(resource)
  }
}

function boundedSheet(resource: string) {
  const [id, range, extra] = resource.split('|')
  const cells = range?.match(sheetRange)
  if (extra !== undefined || !opaqueId.test(id) || !cells) return
  const column = (letters: string) => [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0)
  const width = column(cells[3]) - column(cells[1]) + 1
  const height = Number(cells[4]) - Number(cells[2]) + 1
  if (width >= 1 && width <= 12 && height >= 1 && height <= 25) return { id, range, width, height }
}

async function googleToken(kind: GoogleKind, connection: GoogleConnection, signal: AbortSignal, send: typeof fetch) {
  const authorization = await send(oauthTokenUrl, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'refresh_token', client_id: connection.clientId, client_secret: connection.clientSecret,
      refresh_token: connection.refreshToken,
    }),
  })
  if (!authorization.ok) throw new Error('Google rejected the OAuth refresh')
  const { access_token, scope } = z.object({
    access_token: z.string().min(1).max(4096), scope: z.string().optional(),
  }).parse(await authorization.json())
  if (scope && !scope.split(/\s+/).includes(googleScope(kind, connection.allowWrites))) throw new Error('Google did not grant the required scope')
  return access_token
}

export async function googleRead(kind: GoogleKind, connection: GoogleConnection, resource: string, operation: string, signal: AbortSignal, send = fetch) {
  if (!connection.resources.includes(resource) || !validGoogleResource(kind, resource) || operation !== googleServices[kind].operations[0]) {
    throw new Error('Resource or operation outside the connection grant')
  }
  const headers = { authorization: 'Bearer ' + await googleToken(kind, connection, signal, send), accept: 'application/json' }
  async function request(url: string, query?: URLSearchParams, body?: object) {
    const response = await send(query ? url + '?' + query : url, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal,
      headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) throw new Error('Google rejected the read')
    return response.json()
  }
  const id = encodeURIComponent(resource)
  if (kind === 'gmail') {
    const mailbox = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
    const query = new URLSearchParams({ labelIds: resource, maxResults: '5', fields: 'messages(id)' })
    const page = await request(mailbox, query)
    const ids = z.array(z.object({ id: z.string().regex(opaqueId) })).max(5).parse(page.messages ?? [])
    const details = new URLSearchParams({ format: 'full', fields: 'id,labelIds,snippet,payload(headers)' })
    const shape = z.object({ id: z.string(), labelIds: z.array(z.string()), snippet: field.optional(),
      payload: z.object({ headers: z.array(z.object({ name: z.string(), value: field })).optional() }).optional(),
    })
    const entries = await Promise.all(ids.map(async ({ id: messageId }) => shape.parse(await request(mailbox + '/' + messageId, details))))
    return JSON.stringify(entries.filter(entry => entry.labelIds.includes(resource)).map(({ id: messageId, snippet, payload }) => ({
      id: messageId, snippet, headers: payload?.headers?.filter(header => ['from', 'subject', 'date'].includes(header.name.toLowerCase())),
    })))
  }
  if (kind === 'google_sheets') {
    const [sheet, range] = resource.split('|')
    const url = sheetsBase + sheet + '/values/' + encodeURIComponent(range)
    const payload = await request(url, new URLSearchParams({ fields: 'range,values' }))
    const rows = z.array(z.array(cell)).parse(payload.values ?? [])
    return JSON.stringify({ range, rows: rows.slice(0, 25).map(row => row.slice(0, 12)) })
  }
  if (kind === 'google_drive') {
    const query = new URLSearchParams({
      q: "'" + resource + "' in parents and trashed = false", pageSize: '20',
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime)', orderBy: 'modifiedTime desc',
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    })
    const payload = await request('https://www.googleapis.com/drive/v3/files', query)
    const file = z.object({ id: z.string(), name: field, mimeType: field, modifiedTime: field.optional() })
    return JSON.stringify({ files: z.array(file).max(20).parse(payload.files ?? []), truncated: !!payload.nextPageToken })
  }
  if (kind === 'google_calendar') {
    const query = new URLSearchParams({
      timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + 7 * 86400000).toISOString(),
      maxResults: '20', singleEvents: 'true', orderBy: 'startTime',
      fields: 'nextPageToken,items(summary,start,end,status)',
    })
    const payload = await request('https://www.googleapis.com/calendar/v3/calendars/' + id + '/events', query)
    const time = z.object({ date: field.optional(), dateTime: field.optional(), timeZone: field.optional() })
    const event = z.object({ summary: field.optional(), start: time, end: time, status: field.optional() })
    return JSON.stringify({ events: z.array(event).max(20).parse(payload.items ?? []), truncated: !!payload.nextPageToken })
  }
  if (kind === 'google_analytics') {
    const metrics = ['activeUsers', 'sessions', 'screenPageViews']
    const payload = await request('https://analyticsdata.googleapis.com/v1beta/properties/' + id + ':runReport', undefined, {
      dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }], metrics: metrics.map(name => ({ name })), limit: '1',
    })
    const result = z.array(value).length(metrics.length).parse(payload.rows?.[0]?.metricValues ?? metrics.map(() => ({ value: '0' })))
    return JSON.stringify(Object.fromEntries(metrics.map((metric, index) => [metric, result[index].value])))
  }
  if (kind === 'google_adsense') {
    const query = new URLSearchParams([['dateRange', 'LAST_7_DAYS'], ['metrics', 'ESTIMATED_EARNINGS'], ['currencyCode', 'USD'], ['limit', '1']])
    const payload = await request('https://adsense.googleapis.com/v2/accounts/' + id + '/reports:generate', query)
    return JSON.stringify({ estimatedEarnings: z.array(value).max(1).parse(payload.rows?.[0]?.cells ?? [])[0]?.value ?? '0', currency: 'USD' })
  }
  const date = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - days * 86400000))
  const payload = await request('https://www.googleapis.com/webmasters/v3/sites/' + id + '/searchAnalytics/query', undefined, {
    startDate: date(9), endDate: date(3), rowLimit: 1, dataState: 'final',
  })
  const row = z.object({ clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() })
  return JSON.stringify({ startDate: date(9), endDate: date(3), metrics: payload.rows?.[0] ? row.parse(payload.rows[0]) : null })
}

const writeCell = z.union([z.string().max(250).refine(value => !value.includes('\0')), z.number(), z.boolean()])
export const sheetsUpdateRequest = z.object({
  connection: z.uuid(), resource: z.string().max(240),
  rows: z.array(z.array(writeCell).min(1).max(12)).min(1).max(25),
}).refine(({ resource, rows }) => {
  const sheet = boundedSheet(resource)
  return !!sheet && sheet.range.includes('!') && rows.length <= sheet.height &&
    rows.every(row => row.length <= sheet.width && row.length === rows[0].length)
}, 'Use a named sheet and rows that fit the granted range')

export class GoogleWriteRejected extends Error {}

export async function updateSheetValues(connection: GoogleConnection, input: z.infer<typeof sheetsUpdateRequest>, signal: AbortSignal, send = fetch) {
  const { resource, rows } = sheetsUpdateRequest.parse(input)
  if (!connection.allowWrites || !connection.resources.includes(resource)) throw new GoogleWriteRejected('Range outside the write grant')
  let token
  try { token = await googleToken('google_sheets', connection, signal, send) }
  catch { throw new GoogleWriteRejected('Could not obtain Google authorization') }
  const [sheet, range] = resource.split('|')
  const response = await send(sheetsBase + sheet + '/values/' + encodeURIComponent(range) + '?valueInputOption=RAW', {
    method: 'PUT', redirect: 'error', signal,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ majorDimension: 'ROWS', values: rows }),
  })
  if (response.status >= 400 && response.status < 500) throw new GoogleWriteRejected('Google declined the update')
  if (!response.ok) throw new Error('Google did not confirm the update')
}
