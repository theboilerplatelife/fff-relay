import { z } from 'zod'

export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
})
export type Coordinates = z.infer<typeof coordinatesSchema>

export const timestampSchema = z.string().datetime()
export type Timestamp = z.infer<typeof timestampSchema>

export type Result<T> = { status: 'success'; data: T } | { status: 'error'; error: string }
