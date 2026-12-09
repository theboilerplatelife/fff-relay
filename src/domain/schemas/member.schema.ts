import { z } from 'zod'
import { MAX_MEMBER_DISPLAY_NAME_LENGTH, MAX_SHARED_VISITS } from '../constants'
import { memberCallSchema } from './call.schema'
import { inviteIdSchema, memberIdSchema } from './crypto.schema'
import { batterySchema, locationSchema } from './location.schema'
import { canSeeSchema } from './roster.schema'
import { lookSchema } from './look.schema'
import { sharedVisitSchema } from './visit.schema'

export const displayNameSchema = z.string().trim().min(1).max(MAX_MEMBER_DISPLAY_NAME_LENGTH)

/**
 * The name the group's admin gave a member. It travels in the admin's own signed and encrypted
 * message with the group's places, so the relay never sees it and no member can change it.
 *
 * `answers` came later: the name the member had chosen for themselves when the admin gave this
 * one, approving it or giving another. A name they choose after that asks the admin again. A
 * build from before it drops it, and an entry without it answers nothing but its own name.
 */
export const memberNameSchema = z.object({
  id: memberIdSchema,
  name: displayNameSchema,
  answers: displayNameSchema.optional(),
})
export type MemberName = z.infer<typeof memberNameSchema>

/** Admin only: name a member, or clear the name to fall back to the one they chose. */
export const setMemberNameInputSchema = z.object({
  memberId: memberIdSchema,
  name: displayNameSchema.nullable(),
  /** The name the member had chosen for themselves when the admin gave this one, if any. */
  answers: displayNameSchema.optional(),
})
export type SetMemberNameInput = z.infer<typeof setMemberNameInputSchema>

/**
 * A group member as this device sees them. `displayName` and `location` are null
 * until that member's encrypted profile or location has been received — a null
 * location means "unavailable" and never says why.
 */
/** What someone is in a group: its owner, an admin the owner named, or a member. */
export const roleSchema = z.enum(['owner', 'admin', 'member'])
export type Role = z.infer<typeof roleSchema>

export const groupMemberSchema = z.object({
  id: memberIdSchema,
  displayName: displayNameSchema.nullable(),
  /**
   * True when `displayName` is one the admin gave, or the admin's own: a name nobody but the admin
   * could have chosen. Otherwise it is the member's own choice, and may copy someone else's.
   */
  nameFromAdmin: z.boolean(),
  /** The name this member chose for themselves, once their phone has said. */
  chosenName: displayNameSchema.optional(),
  /**
   * A name this member chose that the admin has not yet answered: approved, or given another in
   * its place. Never the admin's, whose own name is theirs to choose.
   */
  namePending: displayNameSchema.optional(),
  /** Whether they run the group: its owner, or an admin the owner named. */
  isAdmin: z.boolean(),
  /** What they are in the group: its owner, an admin the owner named, or a member. */
  role: roleSchema,
  isSelf: z.boolean(),
  /** Whose location the roster lets this member see. */
  canSee: canSeeSchema,
  location: locationSchema.nullable(),
  /**
   * What their phone says of when they arrived at and left places: the last time, within the
   * hour, and, where they share their visits, the last day's. Read only for alerts: to date one,
   * and to tell whether an arrival this phone saw ended as a stay or as passing by. Absent for this
   * phone's own member, and where their phone says nothing.
   */
  moves: z
    .array(sharedVisitSchema)
    .max(MAX_SHARED_VISITS + 1)
    .optional(),
  /**
   * The departures their phone did not see happen: each tells only when it last saw them inside
   * that place. Read only to tell that an arrival this phone saw held, never to date an alert.
   */
  lastInside: z.array(sharedVisitSchema).max(MAX_SHARED_VISITS).optional(),
  /**
   * Their phone's battery, as their latest location told it. Absent for this phone's own member,
   * and where their phone could not tell, or runs a build from before batteries were shared.
   */
  battery: batterySchema.optional(),
  /**
   * The call their latest location carries: "I'm OK", "I need help", or that one was taken back.
   * Absent for this phone's own member, and where it carries none, or one this build cannot read.
   */
  call: memberCallSchema.optional(),
  /**
   * Whether their build shows calls, as their profile says. Absent until a profile has come.
   */
  showsCalls: z.boolean().optional(),
  /** How this member's circle looks: the admin's choice where given, else their own. */
  look: lookSchema,
  /** The id of the invite they joined with, where their phone has said. */
  joinedWith: inviteIdSchema.optional(),
  /**
   * Their visits are set to always be shared, by the owner or an admin the owner lets set locks:
   * they cannot turn that off.
   */
  visitsLocked: z.boolean(),
  /**
   * They cannot pause sharing their location: set by the owner or an admin the owner lets set
   * locks. On their own phone, by its record of it, which also resumes sharing that was paused.
   */
  pauseLocked: z.boolean(),
  /** Whether they may set and lift locks on others: the owner, and admins the owner lets. */
  mayLock: z.boolean(),
  /** Whether a lock can be set on them at all: never the owner, nor an admin the owner exempted. */
  lockable: z.boolean(),
})
export type GroupMember = z.infer<typeof groupMemberSchema>
