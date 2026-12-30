import type { Readable } from 'node:stream'

/** What a Node server knows of a request once its body has all arrived. */
export interface NodeRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: Buffer
}

/**
 * A request's body once it has all arrived, or null as soon as it is longer than `limit` bytes:
 * what follows is not kept, so that nobody can fill the server's memory with one request.
 */
export function readBody(incoming: Readable, limit: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let length = 0
    incoming.on('data', (chunk: Buffer) => {
      length += chunk.length
      if (length <= limit) chunks.push(chunk)
      else {
        chunks.length = 0
        resolve(null)
      }
    })
    incoming.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

/** Methods a web `Request` refuses a body for, and OPTIONS, whose body nothing reads. */
const BODILESS = ['GET', 'HEAD', 'OPTIONS']

/**
 * The web request the relay answers, or null for one that cannot be made into it, such as TRACE,
 * which `Request` refuses, or an address that is no URL. Anyone can send those to the server, so
 * they must come back as null: thrown in a stream's listener, the error would end the process.
 */
export function toWebRequest({ method, url, headers, body }: NodeRequest): Request | null {
  try {
    const sent = new Headers()
    for (const [name, value] of Object.entries(headers)) {
      if (typeof value === 'string') sent.set(name, value)
    }
    return new Request(`http://relay${url}`, {
      method,
      headers: sent,
      body: BODILESS.includes(method) ? null : new Uint8Array(body),
    })
  } catch {
    return null
  }
}
