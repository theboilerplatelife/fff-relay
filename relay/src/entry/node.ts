import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pushSenderFromEnvironment } from '../push/config'
import { forwarderFromEnvironment } from '../push/forwarder'
import { fetchPost } from '../push/transport'
import { DEFAULT_IDLE_DAYS } from '../idle'
import { MAX_BODY_LENGTH, createRelay } from '../relay'
import { createFileStore } from '../stores/file.store'
import { readBody, toWebRequest } from './node-request'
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

  const answer = async (incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> => {
    const body = await readBody(incoming, MAX_BODY_LENGTH)
    if (body === null) {
      // The connection ends with the answer: the rest of the body is not waited for.
      outgoing.writeHead(413, { connection: 'close' }).end(() => incoming.destroy())
      return
    }
    const request = toWebRequest({
      method: incoming.method ?? 'GET',
      url: incoming.url ?? '/',
      headers: incoming.headers,
      body,
    })
    if (!request) {
      outgoing.writeHead(400).end()
      return
    }
    const response = await handleWebRequest(relay, request)
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    outgoing.end(await response.text())
  }

  const server = createServer((incoming, outgoing) => void answer(incoming, outgoing))
  server.listen(port, () => process.stdout.write(`FFF relay listening on port ${port}\n`))
}

void main()
