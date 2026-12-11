import { z } from 'zod'

/** How the app is drawn: as the phone is set, or light, or dark, whatever the phone's setting. */
export const appearanceSchema = z.enum(['system', 'light', 'dark'])
export type AppearanceChoice = z.infer<typeof appearanceSchema>

/** Whether the bar with “I’m OK” and “I need help” is shown on the map, or tucked away. */
export const callBarSchema = z.enum(['shown', 'tucked'])
export type CallBarChoice = z.infer<typeof callBarSchema>
