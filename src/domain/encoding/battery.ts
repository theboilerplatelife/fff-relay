import type { Battery, SharedBattery } from '../schemas/location.schema'

/** A battery in the short form a location message carries. */
export function toSharedBattery({ percent, charging }: Battery): SharedBattery {
  return [percent, charging ? 1 : 0]
}

/** A battery read back from the short form a location message carries. */
export function fromSharedBattery([percent, charging]: SharedBattery): Battery {
  return { percent, charging: charging === 1 }
}
