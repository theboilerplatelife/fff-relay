import { LOCATION_REPORT_INTERVAL_MS } from '../constants'
import type { LastReport, Location } from '../schemas/location.schema'

/**
 * How much sooner than `LOCATION_REPORT_INTERVAL_MS` a fix may come and still be sent. Fixes come
 * about once a minute, never exactly on time: without this, one a moment early would wait for the
 * next, and the phone would send every two minutes, not one.
 */
const EARLY_SLACK_MS = 10 * 1000

/**
 * Whether a phone should send this fix from its background task: the first, then one at least
 * `LOCATION_REPORT_INTERVAL_MS` after the last sent, moving or not. Only the time counts, never
 * how far the phone has gone, so how often it sends says nothing about whether it moves. A fix
 * dated before the last sent means the clock moved back, and a time from the future must not keep
 * the phone quiet. Crossing the edge of one of the group's places sends one only when this says
 * one is due (`crossPlaceUseCase`), so a crossing never changes when the phone reports.
 */
export function isReportDue(last: LastReport | null, fix: Location): boolean {
  if (last === null) return true
  const elapsed = Date.parse(fix.recordedAt) - Date.parse(last.recordedAt)
  return elapsed < 0 || elapsed >= LOCATION_REPORT_INTERVAL_MS - EARLY_SLACK_MS
}
