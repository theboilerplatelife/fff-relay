import { PassThrough } from 'node:stream'
import { readBody, toWebRequest } from './node-request'

const request = {
  method: 'GET',
  url: '/v2/health',
  headers: { 'x-one': '1', 'set-cookie': ['a', 'b'], 'x-none': undefined },
  body: Buffer.alloc(0),
}

describe('relay → a request to the Node server', () => {
  it('a POST → its path, headers and body', async () => {
    const body = Buffer.from('{"a":1}')
    const made = toWebRequest({ ...request, method: 'POST', url: '/v2/groups', body })
    expect(made?.method).toBe('POST')
    expect(new URL(made?.url ?? '').pathname).toBe('/v2/groups')
    expect(made?.headers.get('x-one')).toBe('1')
    expect(await made?.text()).toBe('{"a":1}')
  })

  it.each(['GET', 'HEAD', 'OPTIONS'])(
    '%s, even one sent with a body → a request without',
    (method) => {
      const made = toWebRequest({ ...request, method, body: Buffer.from('x') })
      expect(made?.method).toBe(method)
      expect(made?.body ?? null).toBeNull()
    },
  )

  it.each([
    ['TRACE', '/'],
    ['GET', ':99999/'],
  ])('%s %s, which no web request can say → null, not an error', (method, url) => {
    expect(toWebRequest({ ...request, method, url })).toBeNull()
  })
})

describe('relay → a request body on the Node server', () => {
  it('up to the limit → all of it; past it → null at once, without waiting for the end', async () => {
    const whole = new PassThrough()
    const read = readBody(whole, 6)
    whole.write('abc')
    whole.end('def')
    expect((await read)?.toString()).toBe('abcdef')

    const endless = new PassThrough()
    const refused = readBody(endless, 6)
    endless.write('abcdefg')
    expect(await refused).toBeNull()
  })
})
