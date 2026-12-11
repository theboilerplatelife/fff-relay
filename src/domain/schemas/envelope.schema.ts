import { z } from 'zod'
import { PROTOCOL_VERSION } from '../constants'
import { timestampSchema } from './common.schema'
import { groupIdSchema, memberIdSchema } from './crypto.schema'

/**
 * What every sealed message names besides its kind and body: its protocol, group, sender,
 * recipient, and when it was sent, so that a box cannot be replayed to someone else or into
 * another group.
 */
export const envelopeFields = {
  v: z.literal(PROTOCOL_VERSION),
  groupId: groupIdSchema,
  from: memberIdSchema,
  to: memberIdSchema,
  sentAt: timestampSchema,
}
