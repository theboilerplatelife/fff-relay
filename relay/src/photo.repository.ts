import { z } from 'zod'
import { ciphertextSchema, keyIdSchema, memberIdSchema, timestampSchema } from '@domain/index'
import { memberRecords } from './member-records'

/** One member's photo, sealed separately for each of the others, each with the pair key it names. */
const photoRecordSchema = z.object({
  writtenAt: timestampSchema,
  boxes: z.record(memberIdSchema, z.object({ keyId: keyIdSchema, ciphertext: ciphertextSchema })),
})
export type PhotoRecord = z.infer<typeof photoRecordSchema>

export const {
  load: loadPhotoRecord,
  save: savePhotoRecord,
  remove: deletePhotoRecord,
} = memberRecords('photo', photoRecordSchema)
