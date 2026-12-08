import { WAKE_DEADLINE_MS } from './sender'
import { fetchPost } from './transport'

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

describe('fetchPost', () => {
  it('→ a POST that refuses redirects, under the wake-up deadline, answered with status and body', async () => {
    const calls: [string, RequestInit | undefined][] = []
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      calls.push([url, init])
      return Promise.resolve({ status: 200, text: () => Promise.resolve('{"outcome":"sent"}') })
    }) as typeof fetch
    const timeout = jest.spyOn(AbortSignal, 'timeout')

    const answer = await fetchPost('https://f.example/v2/forward', { a: 'b' }, '{}')

    expect(answer).toEqual({ status: 200, body: '{"outcome":"sent"}' })
    expect(calls).toHaveLength(1)
    // A forwarder that answered with a redirect could otherwise send this relay anywhere.
    expect(calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: { a: 'b' },
      body: '{}',
      redirect: 'error',
    })
    expect(timeout).toHaveBeenCalledWith(WAKE_DEADLINE_MS)
  })
})
