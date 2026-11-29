import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextCron } from '../apps/control/schedules.ts'

test('cron keeps the configured local hour across daylight saving time', () => {
  const next = nextCron('0 8 * * *', 'Europe/Budapest', new Date('2026-03-28T07:00:00Z'))
  assert.equal(next.toISOString(), '2026-03-29T06:00:00.000Z')
  assert.throws(() => nextCron('0 8 * * *', 'Unknown/Zone', new Date()))
  assert.throws(() => nextCron('* * *', 'UTC', new Date()))
})
