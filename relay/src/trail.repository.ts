import { z } from 'zod'
import { ciphertextSchema, keyIdSchema, memberIdSchema, timestampSchema } from '@domain/index'
import { memberRecords } from './member-records'

/**
 * One member's route of the last day, sealed separately for each member who may see their
 * location, each with the pair key it names, and when it stops being served.
 */
const trailRecordSchema = z.object({
  writtenAt: timestampSchema,
  expiresAt: timestampSchema,
  boxes: z.record(memberIdSchema, z.object({ keyId: keyIdSchema, ciphertext: ciphertextSchema })),
})
export type TrailRecord = z.infer<typeof trailRecordSchema>

export const {
  load: loadTrailRecord,
  save: saveTrailRecord,
  remove: deleteTrailRecord,
} = memberRecords('trail', trailRecordSchema)
