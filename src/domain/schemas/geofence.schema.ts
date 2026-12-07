import { z } from 'zod'
import {
  GEOFENCE_MAX_RADIUS_METERS,
  GEOFENCE_MIN_RADIUS_METERS,
  MAX_GEOFENCE_LABEL_LENGTH,
} from '../constants'
import { coordinatesSchema, timestampSchema } from './common.schema'
import { memberIdSchema, randomIdSchema } from './crypto.schema'

/**
 * Which icon a place shows, by name, such as "school". The app draws each name with the
 * phone's own symbols. The format is checked here, not the list of names: an icon this build
 * does not know shows as the plain place icon, so a newer app can add icons without older
 * ones refusing the whole list of places.
 */
export const placeIconSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)

export const geofenceSchema = z.object({
  id: randomIdSchema,
  label: z.string().trim().min(1).max(MAX_GEOFENCE_LABEL_LENGTH),
  center: coordinatesSchema,
  radiusMeters: z.number().min(GEOFENCE_MIN_RADIUS_METERS).max(GEOFENCE_MAX_RADIUS_METERS),
  /** Absent on places made before places had icons, and shown as the plain place icon. */
  icon: placeIconSchema.optional(),
})
export type Geofence = z.infer<typeof geofenceSchema>

export const createGeofenceInputSchema = geofenceSchema.omit({ id: true })
export type CreateGeofenceInput = z.infer<typeof createGeofenceInputSchema>

/** Admin only: a place as it should now be, found by its id, which never changes. */
export const updateGeofenceInputSchema = geofenceSchema
export type UpdateGeofenceInput = z.infer<typeof updateGeofenceInputSchema>

export const geofenceEventSchema = z.object({
  geofenceId: randomIdSchema,
  geofenceLabel: z.string(),
  memberId: memberIdSchema,
  eventType: z.enum(['arrival', 'departure']),
  occurredAt: timestampSchema,
})
export type GeofenceEvent = z.infer<typeof geofenceEventSchema>
