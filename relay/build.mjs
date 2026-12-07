// Bundles the relay into self-contained files:
//   dist/server.mjs           standalone Node server, for self-hosting
//   dist/netlify-handler.mjs  handler imported by netlify/functions/relay.mjs
//
// The relay shares its protocol code with the app (../src/domain and
// ../src/infrastructure/crypto). Inside the full repository, or the public
// relay repository it is exported to (`npm run relay:export`), the
// node_modules at the root supply the dependencies. On a host that installs only this
// folder (Netlify, with `relay` as the base directory), `nodePaths` lets the
// shared code find them in this folder's node_modules instead.
import { build } from 'esbuild'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

const shared = {
  absWorkingDir: root,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  alias: {
    '@domain': join(root, '../src/domain'),
    '@infrastructure': join(root, '../src/infrastructure'),
  },
  nodePaths: [join(root, 'node_modules')],
  tsconfigRaw: '{}',
  logLevel: 'info',
}

await build({ ...shared, entryPoints: ['src/entry/node.ts'], outfile: 'dist/server.mjs' })
await build({
  ...shared,
  entryPoints: ['src/entry/netlify.ts'],
  outfile: 'dist/netlify-handler.mjs',
})
