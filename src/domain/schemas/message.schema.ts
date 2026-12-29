import { z } from 'zod'
import { MAX_GEOFENCES, MAX_GROUP_MEMBERS, MAX_SHARED_VISITS, MAX_VISIT_LOCKS } from '../constants'
import { MAX_SHARED_STOPS } from '../where-been.constants'
import { sharedCallSchema } from './call.schema'
import { timestampSchema } from './common.schema'
import { groupIdSchema, hybridSignedSchema, lockKeySchema, memberIdSchema } from './crypto.schema'
import { envelopeFields } from './envelope.schema'
import { geofenceSchema } from './geofence.schema'
import { groupSettingsSchema } from './group.schema'
import { lookSchema, memberLookSchema } from './look.schema'
import { locationSchema, sharedBatterySchema } from './location.schema'
import { displayNameSchema, memberNameSchema } from './member.schema'
import { photoSchema } from './photo.schema'
import { sharedStopNameSchema, sharedStopSchema } from './stop.schema'
import { sharedVisitSchema } from './visit.schema'

/**
 * What the owner lets one admin do with locks, as its settings carry it: the admin's id, then one
 * letter. `h`: they may set and lift locks. `x`: their phone cannot be locked. `b`: both. Every
 * entry is the same length. See `lockPowersToSend`.
 */
export const lockPowerEntrySchema = z.string().regex(/^[A-Za-z0-9_-]{43}[hxb]$/)
export type LockPowerEntry = z.infer<typeof lockPowerEntrySchema>

/**
 * The two locks that can be set on someone's phone: `visits`, their visits are always shared; and
 * `pause`, they cannot pause sharing their location. Each is decided on its own, by the same
 * people and under the same rules.
 */
export const lockKindSchema = z.enum(['visits', 'pause'])
export type LockKind = z.infer<typeof lockKindSchema>

/**
 * One lock decision as settings carry it: the key (a member's id, or an open invite's), one letter
 * (`l` locked: their visits are always shared, or they cannot pause; `u` not), and when it was
 * decided, in milliseconds in base 36, nine characters. Every entry is the same length. See
 * `lockDecisionsToSend`.
 */
export const lockDecisionEntrySchema = z.string().regex(/^[A-Za-z0-9_-]{43}[lu][0-9a-z]{9}$/)
export type LockDecisionEntry = z.infer<typeof lockDecisionEntrySchema>

/**
 * A lock decision of one kind: that a member, or whoever joins with an invite, is locked or not,
 * and when that was decided. Each sender keeps one per key and kind, a lift as much as a lock: a
 * lift stands over someone else's older lock.
 */
export const lockDecisionSchema = z.object({
  key: lockKeySchema,
  locked: z.boolean(),
  at: timestampSchema,
})
export type LockDecision = z.infer<typeof lockDecisionSchema>

/**
 * The admin's settings for the group: its places and, as they were added, the names the admin
 * gave members, the group's own settings, the looks, whose visits are always shared, and who
 * cannot pause. A build without a field drops it and still reads the places.
 */
export const adminSettingsBodySchema = z.object({
  geofences: z.array(geofenceSchema).max(MAX_GEOFENCES),
  names: z.array(memberNameSchema).max(MAX_GROUP_MEMBERS).optional(),
  group: groupSettingsSchema.optional(),
  looks: z.array(memberLookSchema).max(MAX_GROUP_MEMBERS).optional(),
  // Each a member's id, or the id of an invite, for whoever joins with it. Sent only in a group
  // with no list of admins, by its owner, as builds from before admins read it.
  visitLocks: z.array(lockKeySchema).max(MAX_VISIT_LOCKS).optional(),
  // The sender's own lock decisions, each with its time, in a group with a list of admins: see
  // `lockDecisionsToSend`. An entry of any other shape fails the whole settings.
  lockDecisions: z.array(lockDecisionEntrySchema).max(MAX_VISIT_LOCKS).optional(),
  // The sender's own decisions of who cannot pause, the same way, in every group: with a list of
  // admins or without. A build from before drops them, and its person can then pause.
  pauseDecisions: z.array(lockDecisionEntrySchema).max(MAX_VISIT_LOCKS).optional(),
  // What the owner lets each admin do with locks: one entry for each admin it lets do anything
  // but the default. Read only from the owner's settings; an admin's carry filler of the same
  // length. An entry of any other shape fails the whole settings, as any other field would.
  lockPowers: z.array(lockPowerEntrySchema).max(MAX_GROUP_MEMBERS).optional(),
  // The version of the owner's list of admins the sender's phone held when it sealed these: 0
  // with none. Every settings carry it, an admin's too, but it is read only from the owner's: the
  // lock powers above were made under that list, and are in force on no other phone that holds a
  // later one (`powersInForce`).
  lockPowersUnder: z.number().int().nonnegative().optional(),
})
export type AdminSettingsBody = z.infer<typeof adminSettingsBodySchema>

/** The admin's settings as one message carried them, and when it was sent. */
export const settingsHeardSchema = z.object({
  sentAt: timestampSchema,
  body: adminSettingsBodySchema,
})
export type SettingsHeard = z.infer<typeof settingsHeardSchema>

/**
 * What the owner's latest settings say of locks: who may set them, who cannot be locked, and the
 * version of the owner's list of admins they were made under. Kept without that version, as no
 * build has, it reads as made under none, and is in force on no phone holding a list of admins.
 */
export const lockPowersSchema = z.object({
  sentAt: timestampSchema,
  lockHolders: z.array(memberIdSchema).max(MAX_GROUP_MEMBERS),
  lockExempt: z.array(memberIdSchema).max(MAX_GROUP_MEMBERS),
  under: z.number().int().nonnegative().default(0),
})
export type LockPowers = z.infer<typeof lockPowersSchema>

/**
 * What one of those who run the group decided of locks, as the newest of their settings a phone
 * has taken carried it: when those were sent, and every decision of the sender's own, each with
 * its time (never later than `sentAt`). A sender's settings always carry all its decisions, so a
 * later one replaces an earlier whole. Settings without `lockDecisions`, as in a group with no
 * list of admins, decide each key in `visitLocks` locked, and every other free, as of `sentAt`.
 */
export const lockEntrySchema = z.object({
  from: memberIdSchema,
  sentAt: timestampSchema,
  /** Whose visits are always shared. */
  decisions: z.array(lockDecisionSchema).max(MAX_VISIT_LOCKS),
  // Settings that only list the keys they lock (`visitLocks`) speak of every key: one they leave
  // out is decided free, as of when they were sent. Of visits only.
  listsEveryLock: z.literal(true).optional(),
  // Who cannot pause, as the same settings carried it. Came later: an entry saved without it, or
  // made from settings without it, holds no such decision.
  pauseDecisions: z.array(lockDecisionSchema).max(MAX_VISIT_LOCKS).optional(),
})
export type LockEntry = z.infer<typeof lockEntrySchema>

/**
 * The copy a phone keeps of the newest admin's settings it has taken, so that it never takes an
 * older version from the relay for the current one. On the admin's own phone, those are the
 * settings it last sent.
 *
 * `powers` and `ledger` came later, and a copy saved without them still reads. `powers` is what
 * the owner's newest settings said of locks; `ledger`, for each of those who run the group, their
 * latest statement of whose visits are always shared and who cannot pause, each decision with
 * its time.
 * Each is kept never older than what is held, so a relay that serves old settings again cannot
 * change who holds locks, nor whose visits are locked.
 */
export const settingsCopySchema = z.object({
  groupId: groupIdSchema,
  kept: settingsHeardSchema.optional(),
  powers: lockPowersSchema.optional(),
  ledger: z.array(lockEntrySchema).max(MAX_GROUP_MEMBERS).optional(),
})
export type SettingsCopy = z.infer<typeof settingsCopySchema>

export const messageKindSchema = z.enum(['location', 'profile', 'geofences'])
export type MessageKind = z.infer<typeof messageKindSchema>

/**
 * The plaintext of an encrypted box. It names its sender, recipient, and group
 * so a box cannot be replayed to someone else or into another group.
 */
export const messageSchema = z.discriminatedUnion('kind', [
  z.object({
    ...envelopeFields,
    kind: z.literal('location'),
    // `visits` came later: a build without it drops it and still reads the location. Left out by
    // a member who keeps their visits to themselves, which is not the same as an empty list.
    // `move` came after it: the last time the sender arrived at or left a place, within the
    // last hour, so an alert raised late shows when it happened. Told whoever may see the
    // location, by a member who keeps their visits to themselves too: one answer, the latest.
    // `battery` came after that: how full the sender's battery is, and whether it is charging.
    // Left out by a phone that cannot tell; a build from before it drops it.
    // `approx` came after that: the place in `visits` of each the sender's phone did not see
    // happen, and dated by a time it happened after (a departure) or by (an arrival). Left out
    // when there is none; a build from before it drops it and shows those times as they are.
    // `call` came after that: "I'm OK" or "I need help", for an hour after the tap (`callOf`).
    // `stops` came after that: the newest of the last day, where visits are told and with them.
    // `stopNames` came after that: what the sender calls those of `stops` they named, as many as
    // fit in the box (`fittingStopNames`); a build from before it drops it.
    body: z.object({
      location: locationSchema,
      visits: z.array(sharedVisitSchema).max(MAX_SHARED_VISITS).optional(),
      move: sharedVisitSchema.optional(),
      battery: sharedBatterySchema.optional(),
      approx: z
        .array(
          z
            .number()
            .int()
            .nonnegative()
            .max(MAX_SHARED_VISITS - 1),
        )
        .max(MAX_SHARED_VISITS)
        .optional(),
      call: sharedCallSchema.optional(),
      stops: z.array(sharedStopSchema).max(MAX_SHARED_STOPS).optional(),
      stopNames: z.array(sharedStopNameSchema).max(MAX_SHARED_STOPS).optional(),
    }),
  }),
  z.object({
    ...envelopeFields,
    kind: z.literal('profile'),
    // `admission` is the proof this member joined with, signed with their invite's secret, so
    // that what the admin set on that invite can be shown to be meant for them
    // (`inviteJoinedWith`). The owner's has none. `features` came later: what the sender's
    // build shows (`calls`); a later build may add a word, in this same shape.
    body: z.object({
      displayName: displayNameSchema,
      look: lookSchema.optional(),
      admission: hybridSignedSchema.optional(),
      features: z
        .array(z.string().regex(/^[a-z][a-z-]{0,23}$/))
        .max(8)
        .optional(),
    }),
  }),
  z.object({
    ...envelopeFields,
    kind: z.literal('geofences'),
    body: adminSettingsBodySchema,
  }),
])
export type Message = z.infer<typeof messageSchema>

/** The part of a message its author chooses: what kind it is and what it says. */
export type MessageContent = {
  [K in MessageKind]: Pick<Extract<Message, { kind: K }>, 'kind' | 'body'>
}[MessageKind]

/**
 * A member's photo, sealed for each other member like a profile and signed the same way. It is
 * kept apart from the messages above: the relay hands it over only to a phone that asks, so a
 * phone downloads it once, when the id in the member's profile changes.
 */
export const photoMessageSchema = z.object({
  ...envelopeFields,
  kind: z.literal('photo'),
  body: photoSchema,
})
export type PhotoMessage = z.infer<typeof photoMessageSchema>
