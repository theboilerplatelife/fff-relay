// Netlify Function entry point. The handler is built by `npm run build`.
import { handle } from '../../dist/netlify-handler.mjs'

export default (request, context) => handle(request, context)

// `/v2` is the protocol the relay speaks; `/v1` is answered so that old builds are told to update.
export const config = { path: ['/v2/*', '/v1/*'] }
