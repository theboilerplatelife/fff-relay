import { z } from 'zod'
import { MAX_GROUP_MEMBERS, MAX_PHOTO_BYTES } from '../constants'
import { timestampSchema } from './common.schema'
import { memberIdSchema } from './crypto.schema'
import { keyIdSchema } from './pair-key.schema'

/** Names one photo a member chose, so a phone can tell a new photo from one it already has. */
export const photoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/)
export type PhotoId = z.infer<typeof photoIdSchema>

/** The most characters a photo's JPEG takes in base64. */
const MAX_JPEG_BASE64_LENGTH = Math.ceil(MAX_PHOTO_BYTES / 3) * 4

/**
 * A JPEG in base64, no bigger than `MAX_PHOTO_BYTES`. It must start with the JPEG marker
 * (FF D8 FF, which is "/9j/" in base64), so nothing but a JPEG is handed to the image decoder.
 */
export const jpegSchema = z
  .string()
  .max(MAX_JPEG_BASE64_LENGTH)
  .regex(/^\/9j\/[A-Za-z0-9+/]*={0,2}$/)
  .refine((jpeg) => jpeg.length % 4 === 0)

/** A member's photo: a small square JPEG, and the id their profile names it by. */
export const photoSchema = z.object({ id: photoIdSchema, jpeg: jpegSchema })
export type Photo = z.infer<typeof photoSchema>

/** This device's own photo, and what it knows about sending it. */
export const ownPhotoSchema = photoSchema.extend({
  /**
   * The pair keys it was last sealed with, one for each member it was sealed for: it is sent again
   * when someone joins, or when this phone renews the key it keeps for someone. Kept before pair
   * keys, a photo has none, and is sent again once.
   */
  sentUnder: z.array(keyIdSchema).max(MAX_GROUP_MEMBERS).default([]),
  /** When sending it last failed, or null. */
  failedAt: timestampSchema.nullable(),
})
export type OwnPhoto = z.infer<typeof ownPhotoSchema>

/** Another member's photo as this device knows it: the id their profile names, and the JPEG. */
export const knownPhotoSchema = z.object({
  id: photoIdSchema,
  /** Null until the relay has handed it over. */
  jpeg: jpegSchema.nullable(),
  /** When this device last asked for it and did not get it, or null. */
  askedAt: timestampSchema.nullable(),
})
export type KnownPhoto = z.infer<typeof knownPhotoSchema>

/** The photos a device keeps: its own, and other members' by member id. */
export const photoStoreSchema = z.object({
  own: ownPhotoSchema.nullable(),
  members: z
    .record(memberIdSchema, knownPhotoSchema)
    .refine((members) => Object.keys(members).length <= MAX_GROUP_MEMBERS),
})
export type PhotoStore = z.infer<typeof photoStoreSchema>

export const EMPTY_PHOTO_STORE: PhotoStore = { own: null, members: {} }
