import { EMPTY_ALERT_STATE } from '../schemas/alerts.schema'
import type { AlertState } from '../schemas/alerts.schema'
import type { Geofence } from '../schemas/geofence.schema'
import type { GroupMember } from '../schemas/member.schema'
import { isPersonWatched, maySee } from './person-alerts'

/**
 * Whether this person has any alert on, of any kind: for a place, or for a person. While none is,
 * this device keeps nothing for alerts, and there is nothing to agree to the relay waking it for.
 */
export function hasAlertsOn(state: AlertState): boolean {
  return state.places.length > 0 || (state.people ?? []).some(isPersonWatched)
}

/**
 * What this device keeps once the last alert is turned off: nothing for alerts, but what it keeps
 * for calls, which do not depend on any alert being on.
 */
export function withoutAlerts(state: AlertState): AlertState {
  return state.calls ? { ...EMPTY_ALERT_STATE, calls: state.calls } : EMPTY_ALERT_STATE
}

/** The group as an alert can fire in it: its places, if known, and its members. */
export interface AlertGroup {
  readonly geofences: readonly Geofence[] | null
  readonly members: readonly GroupMember[]
}

/**
 * Whether any alert this person has on could fire now: one for a place that still exists, or for
 * a person in the group this phone may see. A watched place the admin deleted, or someone who
 * left or is no longer seen, raises nothing, so the relay need not wake this phone for them.
 */
export function hasLiveAlerts(state: AlertState, group: AlertGroup): boolean {
  const places = new Set((group.geofences ?? []).map((place) => place.id))
  if (state.places.some((id) => places.has(id))) return true
  return (state.people ?? []).some(
    (choice) =>
      isPersonWatched(choice) &&
      group.members.some(
        (member) => member.id === choice.memberId && maySee(group.members, member),
      ),
  )
}

/**
 * Whether this phone asked the group's relay to wake it: its person agreed to be woken for their
 * alerts, or let calls wake it. A wake-up names no relay, so a phone in several groups syncs, when
 * woken, only those that may have woken it.
 */
export function asksToBeWoken(state: AlertState): boolean {
  return state.wake === true || state.calls?.wake === true
}
