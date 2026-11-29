import assert from 'node:assert/strict'
import { test } from 'node:test'
import { googleConnection, googleRead, sheetsUpdateRequest, updateSheetValues, validGoogleResource } from '../apps/control/google.ts'

const client = { clientId: 'test-client-123.apps.googleusercontent.com', clientSecret: 'client-test-secret', refreshToken: 'refresh-test-secret' }
const token = 'access-test-secret'
const signal = AbortSignal.timeout(5000)

function googleFixture(scope: string, response: (url: URL, options?: RequestInit) => Response): typeof fetch {
  return async (input, options) => {
    const url = new URL(String(input))
    assert.equal(options?.redirect, 'error')
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const grant = new URLSearchParams(String(options?.body))
      assert.equal(grant.get('grant_type'), 'refresh_token')
      assert.equal(grant.get('refresh_token'), client.refreshToken)
      assert.equal(grant.get('client_secret'), client.clientSecret)
      return Response.json({ scope: 'https://www.googleapis.com/auth/' + scope, access_token: token })
    }
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token)
    return response(url, options)
  }
}

test('Google Sheets limits grants by workbook, range and size before refreshing a token', async () => {
  const resource = 'workbook|Report!A1:D10'
  const config = googleConnection.parse({ ...client, resources: [resource] })
  const send = googleFixture('spreadsheets.readonly', url => {
    assert.equal(url.href, 'https://sheets.googleapis.com/v4/spreadsheets/workbook/values/Report!A1%3AD10?fields=range%2Cvalues')
    return Response.json({ range: 'Report!A1:D10', values: [['Name', 'Count'], ['Port', 8]], inaccessible: token })
  })
  const result = await googleRead('google_sheets', config, resource, 'read_values', signal, send)
  assert.deepEqual(JSON.parse(result).rows[1], ['Port', 8])
  assert.ok(!result.includes(token))
  assert.equal(validGoogleResource('google_sheets', 'workbook|A1:AZ80000'), false)
  const noFetch: typeof fetch = () => { throw new Error('Request left broker') }
  await assert.rejects(googleRead('google_sheets', config, 'workbook|Report!A2:A3', 'read_values', signal, noFetch), /outside/)
  await assert.rejects(googleRead('google_sheets', config, resource, 'write_values', signal, noFetch), /outside/)
})

test('Gmail projects only selected headers and snippets from the granted label', async () => {
  const config = googleConnection.parse({ ...client, resources: ['INBOX'] })
  const send = googleFixture('gmail.readonly', url => {
    assert.equal(url.hostname, 'gmail.googleapis.com')
    if (url.pathname.endsWith('/messages')) {
      assert.equal(url.searchParams.get('labelIds'), 'INBOX')
      return Response.json({ messages: [{ id: 'in-grant' }, { id: 'outside' }] })
    }
    assert.equal(url.searchParams.get('fields'), 'id,labelIds,snippet,payload(headers)')
    const id = url.pathname.split('/').at(-1)
    return Response.json({ id, labelIds: [id === 'in-grant' ? 'INBOX' : 'TRASH'], snippet: 'Fixture',
      payload: { body: token, headers: [{ name: 'Subject', value: 'Port mail' }, { name: 'To', value: token }] },
    })
  })
  const result = await googleRead('gmail', config, 'INBOX', 'recent_messages', signal, send)
  assert.deepEqual(JSON.parse(result), [{ id: 'in-grant', snippet: 'Fixture', headers: [{ name: 'Subject', value: 'Port mail' }] }])
})

test('Google reporting sends fixed reads to the correct provider and encodes the property', async () => {
  const resource = 'https://example.test/path/'
  const config = googleConnection.parse({ ...client, resources: [resource] })
  const send = googleFixture('webmasters.readonly', (url, options) => {
    assert.equal(url.href, 'https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.test%2Fpath%2F/searchAnalytics/query')
    assert.equal(options?.method, 'POST')
    assert.equal(JSON.parse(String(options?.body)).dataState, 'final')
    return Response.json({ rows: [{ clicks: 2, impressions: 9, ctr: 0.2, position: 4 }] })
  })
  assert.equal(JSON.parse(await googleRead('google_search_console', config, resource, 'search_performance', signal, send)).metrics.clicks, 2)
})

test('Google list connectors enforce their configured parent and bounded result counts', async () => {
  const drive = googleConnection.parse({ ...client, resources: ['folder_1'] })
  const files = await googleRead('google_drive', drive, 'folder_1', 'list_files', signal, googleFixture('drive.metadata.readonly', url => {
    assert.equal(url.pathname, '/drive/v3/files')
    assert.equal(url.searchParams.get('q'), "'folder_1' in parents and trashed = false")
    assert.equal(url.searchParams.get('pageSize'), '20')
    return Response.json({ nextPageToken: 'marker', files: [{ id: 'file', name: 'Report', mimeType: 'text/plain', content: token }] })
  }))
  assert.deepEqual(JSON.parse(files), { files: [{ id: 'file', name: 'Report', mimeType: 'text/plain' }], truncated: true })

  const calendar = googleConnection.parse({ ...client, resources: ['primary'] })
  const events = await googleRead('google_calendar', calendar, 'primary', 'upcoming_events', signal, googleFixture('calendar.events.readonly', url => {
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events')
    assert.equal(url.searchParams.get('maxResults'), '20')
    const days = (Date.parse(url.searchParams.get('timeMax')!) - Date.parse(url.searchParams.get('timeMin')!)) / 86400000
    assert.ok(days >= 6.99 && days <= 7.01)
    return Response.json({ items: [{ summary: 'Review', start: { date: '2026-11-29' }, end: { date: '2026-11-30' }, description: token }] })
  }))
  assert.deepEqual(JSON.parse(events).events[0], { summary: 'Review', start: { date: '2026-11-29' }, end: { date: '2026-11-30' } })
})

test('Analytics and AdSense use scoped seven-day reports', async () => {
  const analytics = googleConnection.parse({ ...client, resources: ['123456'] })
  const traffic = await googleRead('google_analytics', analytics, '123456', 'traffic', signal, googleFixture('analytics.readonly', (url, options) => {
    assert.equal(url.pathname, '/v1beta/properties/123456:runReport')
    assert.deepEqual(JSON.parse(String(options?.body)).dateRanges, [{ startDate: '7daysAgo', endDate: 'yesterday' }])
    return Response.json({ rows: [{ metricValues: [{ value: '5' }, { value: '6' }, { value: '7' }] }] })
  }))
  assert.deepEqual(JSON.parse(traffic), { activeUsers: '5', sessions: '6', screenPageViews: '7' })

  const adsense = googleConnection.parse({ ...client, resources: ['pub-1234567890123456'] })
  const earnings = await googleRead('google_adsense', adsense, 'pub-1234567890123456', 'earnings', signal, googleFixture('adsense.readonly', url => {
    assert.equal(url.pathname, '/v2/accounts/pub-1234567890123456/reports:generate')
    assert.equal(url.searchParams.get('dateRange'), 'LAST_7_DAYS')
    assert.equal(url.searchParams.get('currencyCode'), 'USD')
    return Response.json({ rows: [{ cells: [{ value: '20.10' }] }] })
  }))
  assert.deepEqual(JSON.parse(earnings), { estimatedEarnings: '20.10', currency: 'USD' })
})

test('Google Sheets writes only approved literal cells within the exact named range', async () => {
  const resource = 'workbook|Report!B2:C4'
  const input = { connection: 'a2f24ac0-1d91-4da1-9bb1-35c9ffa99542', resource, rows: [['=1+1', 5], ['', true]] }
  const config = googleConnection.parse({ ...client, resources: [resource], allowWrites: true })
  const send = googleFixture('spreadsheets', (url, options) => {
    assert.equal(url.href, 'https://sheets.googleapis.com/v4/spreadsheets/workbook/values/Report!B2%3AC4?valueInputOption=RAW')
    assert.equal(options?.method, 'PUT')
    assert.deepEqual(JSON.parse(String(options?.body)), { majorDimension: 'ROWS', values: input.rows })
    return Response.json({ updatedCells: 4 })
  })
  await updateSheetValues(config, input, signal, send)

  const noFetch: typeof fetch = () => { throw new Error('Request left broker') }
  await assert.rejects(updateSheetValues({ ...config, allowWrites: false }, input, signal, noFetch), /outside the write grant/)
  await assert.rejects(updateSheetValues(config, { ...input, resource: 'other|Report!B2:C4' }, signal, noFetch), /outside the write grant/)
  assert.equal(sheetsUpdateRequest.safeParse({ ...input, resource: 'workbook|A1:C4' }).success, false)
  assert.equal(sheetsUpdateRequest.safeParse({ ...input, rows: [['a', 'b', 'c']] }).success, false)
  assert.equal(sheetsUpdateRequest.safeParse({ ...input, rows: [['a'], ['b', 'c']] }).success, false)
})
