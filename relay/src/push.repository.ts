import { z } from 'zod'
import { pushTokenSchema, timestampSchema } from '@domain/index'
import { memberRecords } from './member-records'

/**
 * Where a member asked to be woken, and when they last were: their Expo push token, or that token
 * sealed for FFF's forwarder, which this relay cannot read. Records kept before forwarding hold
 * the first, and read as they did.
 */
const pushRecordSchema = z.object({
  token: pushTokenSchema,
  wokenAt: timestampSchema.nullable(),
})
export type PushRecord = z.infer<typeof pushRecordSchema>

export const {
  load: loadPushRecord,
  save: savePushRecord,
  remove: deletePushRecord,
} = memberRecords('push', pushRecordSchema)
