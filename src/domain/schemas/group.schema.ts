import { z } from 'zod'
import { MAX_GROUP_NAME_LENGTH } from '../constants'

/** What the group is called, such as "The Smiths". Only the admin sets it. */
export const groupNameSchema = z.string().trim().min(1).max(MAX_GROUP_NAME_LENGTH)

/**
 * Which map a phone draws: the open map (OpenFreeMap, from OpenStreetMap's data), or the one its
 * maker offers (Apple's on an iPhone, Google's on Android). Each sees which areas of the map a
 * phone that shows it loads.
 */
export const mapChoiceSchema = z.enum(['open', 'platform'])
export type MapChoice = z.infer<typeof mapChoiceSchema>

/**
 * The admin's choices for the group as a whole. They travel signed and encrypted with the
 * group's places, so the relay never sees them.
 */
export const groupSettingsSchema = z.object({
  /** Null until the admin names the group. */
  name: groupNameSchema.nullable(),
  /**
   * Whether members may change their own name and picture in the app. Their phones honour it;
   * a name the admin gives still wins wherever it matters, as on alerts.
   */
  membersMayRename: z.boolean(),
  /**
   * The map the group's phones draw, unless someone chose otherwise on their own phone
   * (`Membership.mapOverride`). Absent, as in settings from before it could be chosen, each phone
   * draws its usual one (`usualMap`). Builds from before it was kept drop it when they read it, so
   * settings an admin on such a build sends go out without it.
   */
  map: mapChoiceSchema.optional(),
})
export type GroupSettings = z.infer<typeof groupSettingsSchema>

/** A group whose admin has chosen nothing yet, as every group before these settings existed. */
export const DEFAULT_GROUP_SETTINGS: GroupSettings = { name: null, membersMayRename: true }
