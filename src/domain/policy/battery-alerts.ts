import { LOW_BATTERY_CLEAR_PERCENT, LOW_BATTERY_PERCENT } from '../constants'
import type { Battery } from '../schemas/location.schema'

/** True when a phone may soon go quiet: low, and not on a charger. */
export function isBatteryLow({ percent, charging }: Battery): boolean {
  return !charging && percent <= LOW_BATTERY_PERCENT
}

/** Whether one has been told in this episode, and the percent to tell of now, if any. */
export interface BatteryStep {
  readonly told: boolean
  readonly tell: number | null
}

/**
 * One report in a low-battery episode, which starts at a report of a low battery
 * (`isBatteryLow`) and ends at one of `LOW_BATTERY_CLEAR_PERCENT` or more. It is told once, at
 * its start. Charging alone neither starts nor ends one, so a loose charger, or a battery
 * wobbling either side of the line, is not told again. A report that says nothing of the battery
 * changes nothing. The same report judged again tells nothing more.
 */
export function batteryStep(told: boolean, battery: Battery | undefined): BatteryStep {
  if (!battery) return { told, tell: null }
  if (battery.percent >= LOW_BATTERY_CLEAR_PERCENT) return { told: false, tell: null }
  if (told || !isBatteryLow(battery)) return { told, tell: null }
  return { told: true, tell: battery.percent }
}
