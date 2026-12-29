import { createServer } from 'node:http'
import { pushSenderFromEnvironment } from '../push/config'
import { forwarderFromEnvironment } from '../push/forwarder'
import { fetchPost } from '../push/transport'
import { DEFAULT_IDLE_DAYS } from '../idle'
import { createRelay } from '../relay'
import { createFileStore } from '../stores/file.store'
import { setting, textSetting } from './setting'
import { handleWebRequest } from './web'

const DEFAULT_PORT = 8787
const DEFAULT_MAX_GROUPS = 100
const DEFAULT_DATA_DIR = './fff-relay-data'

/** Runs the relay as a standalone Node server, for self-hosting. */
async function main(): Promise<void> {
  const port = setting(process.env['PORT'], DEFAULT_PORT)
  const relay = createRelay({
    store: await createFileStore(textSetting(process.env['FFF_DATA_DIR'], DEFAULT_DATA_DIR)),
    maxGroups: setting(process.env['FFF_MAX_GROUPS'], DEFAULT_MAX_GROUPS),
    idleDays: setting(process.env['FFF_IDLE_DAYS'], DEFAULT_IDLE_DAYS),
    now: () => new Date(),
    push: pushSenderFromEnvironment(process.env, fetchPost),
    forwarder: forwarderFromEnvironment(process.env, fetchPost),
    // The server keeps running after it answers, so the work simply carries on.
    defer: (work) => void work,
  })

  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = []
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
    incoming.on('end', () => {
      const method = incoming.method ?? 'GET'
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string') headers.set(name, value)
      }
      const request = new Request(`http://relay${incoming.url ?? '/'}`, {
        method,
        headers,
        body: method === 'GET' || method === 'OPTIONS' ? null : Buffer.concat(chunks),
      })
      void handleWebRequest(relay, request).then(async (response) => {
        outgoing.writeHead(response.status, Object.fromEntries(response.headers))
        outgoing.end(await response.text())
      })
    })
  })
  server.listen(port, () => process.stdout.write(`FFF relay listening on port ${port}\n`))
}

void main()
