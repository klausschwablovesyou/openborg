import { CronExpressionParser } from 'cron-parser'

export function nextCron(expression: string, timezone: string, after: Date) {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) throw new Error('Use a five-field cron expression')
  new Intl.DateTimeFormat('en', { timeZone: timezone })
  return CronExpressionParser.parse('0 ' + fields.join(' '), { tz: timezone, currentDate: after }).next().toDate()
}
