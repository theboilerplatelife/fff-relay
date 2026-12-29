import { LOCATION_BODY_BYTES } from '../constants'
import { utf8Length } from '../protocol/padding'
import { NO_STOP_NAME } from '../schemas/stop.schema'
import type { SharedStopName, Stop, StopName } from '../schemas/stop.schema'
import { MAX_SHARED_STOP_NAME_LENGTH } from '../where-been.constants'
import type { VisitState } from '../schemas/visit.schema'
import { cutName, plainName } from './plain-name'

/** `stop` under the name `given`, in place of whatever it was called before. */
export function renamed<T extends Pick<Stop, 'name' | 'named'>>(stop: T, given: StopName): T {
  return { ...stop, name: given.name, named: given.named }
}

/**
 * This phone's stops with the one that began at `start` called `given`: an ended one, or the stay
 * under way, which keeps the name when it becomes one. Where none began then, as they are.
 */
export function withStopName(state: VisitState, start: string, given: StopName): VisitState {
  const stops = state.stops ?? []
  if (stops.some((stop) => stop.start === start)) {
    return { ...state, stops: stops.map((s) => (s.start === start ? renamed(s, given) : s)) }
  }
  const { stay } = state
  return stay?.since === start ? { ...state, stay: renamed(stay, given) } : state
}

/** What a stop is called, and whether its own person chose that rather than this phone's. */
export interface StopCalled extends StopName {
  /** Told by the person whose stop it is: their words, to be shown in quotation marks. */
  readonly byThem: boolean
}

/**
 * What a phone calls a stop: the name its own person picked, or else the one the stop's person
 * told, or null for none. A name kept by a build from before places were offered is an address.
 */
export function stopCalled(stop: Stop): StopCalled | null {
  if (stop.name && stop.name !== NO_STOP_NAME) {
    return { name: stop.name, named: stop.named ?? 'address', byThem: false }
  }
  return stop.told ? { ...stop.told, byThem: true } : null
}

/**
 * The names this phone's person picked for the stops a location message tells, each with its
 * stop's place among them. One from a build that said names are never sent is not told.
 */
export function stopNamesToShare(told: readonly Stop[]): SharedStopName[] {
  return told.flatMap(({ name, named }, index): SharedStopName[] =>
    name && named
      ? [[index, named === 'place' ? 1 : 0, cutName(name, MAX_SHARED_STOP_NAME_LENGTH)]]
      : [],
  )
}

/**
 * The names that fit in a location box beside `body`, what else it says, the newest stops' first:
 * a box is always one size, so that its length tells the relay nothing, and a name that would
 * make it longer is left out. It is told again with a later location that has the room.
 */
export function fittingStopNames(
  body: Readonly<Record<string, unknown>>,
  names: readonly SharedStopName[],
): SharedStopName[] {
  let room = LOCATION_BODY_BYTES - utf8Length(JSON.stringify({ ...body, stopNames: [] }))
  const fitting: SharedStopName[] = []
  for (const name of [...names].reverse()) {
    // Each after the first has a comma before it.
    const bytes = utf8Length(JSON.stringify(name)) + (fitting.length > 0 ? 1 : 0)
    if (bytes > room) continue
    room -= bytes
    fitting.unshift(name)
  }
  return fitting
}

/**
 * What a message says its sender calls the stop at `index` of its stops, if anything: on one
 * plain line, since it is text another person's phone chose (`plainName`).
 */
export function toldStopName(
  names: readonly SharedStopName[] | undefined,
  index: number,
): StopName | null {
  const told = names?.find(([at]) => at === index)
  const name = plainName(told?.[2])
  return told && name ? { name, named: told[1] === 1 ? 'place' : 'address' } : null
}
