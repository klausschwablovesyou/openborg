export const googleKinds = [
  'gmail', 'google_sheets', 'google_drive', 'google_calendar', 'google_analytics', 'google_adsense', 'google_search_console',
] as const
export type GoogleKind = typeof googleKinds[number]

export const googleServices = {
  gmail: { name: 'Gmail', resource: 'Label IDs', example: 'INBOX', scope: 'gmail.readonly', operations: ['recent_messages'] },
  google_sheets: { name: 'Google Sheets', resource: 'Spreadsheet IDs and ranges', example: 'spreadsheetId|Sheet1!A1:F20', scope: 'spreadsheets.readonly', operations: ['read_values'] },
  google_drive: { name: 'Google Drive', resource: 'Folder IDs', example: 'Folder ID', scope: 'drive.metadata.readonly', operations: ['list_files'] },
  google_calendar: { name: 'Google Calendar', resource: 'Calendar IDs', example: 'primary', scope: 'calendar.events.readonly', operations: ['upcoming_events'] },
  google_analytics: { name: 'Google Analytics', resource: 'GA4 property IDs', example: '123456789', scope: 'analytics.readonly', operations: ['traffic'] },
  google_adsense: { name: 'Google AdSense', resource: 'Publisher IDs', example: 'pub-1234567890123456', scope: 'adsense.readonly', operations: ['earnings'] },
  google_search_console: { name: 'Google Search Console', resource: 'Properties', example: 'sc-domain:example.com', scope: 'webmasters.readonly', operations: ['search_performance'] },
} as const

export function isGoogleKind(kind: string): kind is GoogleKind {
  return googleKinds.some(service => service === kind)
}
