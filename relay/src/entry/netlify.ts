import { pushSenderFromEnvironment } from '../push/config'
import { fetchPost } from '../push/transport'
import { DEFAULT_IDLE_DAYS } from '../idle'
import { createRelay } from '../relay'
import { createNetlifyBlobsStore } from '../stores/netlify-blobs.store'
import { setting } from './setting'
import { handleWebRequest } from './web'

const DEFAULT_MAX_GROUPS = 12

/** The part of Netlify's function context the relay uses. */
interface NetlifyContext {
  /** Present on functions deployed since March 2025. */
  readonly waitUntil?: (work: Promise<unknown>) => void
}

/** The Netlify Function handler. Bundled by `npm run build:netlify`. */
export function handle(request: Request, netlify?: NetlifyContext): Promise<Response> {
  const waitUntil = netlify?.waitUntil?.bind(netlify)
  const relay = createRelay({
    store: createNetlifyBlobsStore(),
    maxGroups: setting(process.env['FFF_MAX_GROUPS'], DEFAULT_MAX_GROUPS),
    idleDays: setting(process.env['FFF_IDLE_DAYS'], DEFAULT_IDLE_DAYS),
    now: () => new Date(),
    push: pushSenderFromEnvironment(process.env, fetchPost),
    ...(waitUntil ? { defer: waitUntil } : {}),
  })
  return handleWebRequest(relay, request)
}
