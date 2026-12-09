/**
 * The longest sealed route box the relay keeps (`trailRequestSchema`): a member's route of the
 * last day, sealed for one member who may see their location. A phone fills every route box out to
 * one size before it seals it, well below this, which leaves that size room to grow without the
 * relay having to change.
 */
export const MAX_TRAIL_CIPHERTEXT_LENGTH = 8_192
