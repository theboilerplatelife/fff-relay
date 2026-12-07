import { getStore } from '@netlify/blobs'
import type { RelayStore } from '../store'

const STORE_NAME = 'fff-relay'

/** Stores values in Netlify Blobs, read with strong consistency. */
export function createNetlifyBlobsStore(): RelayStore {
  const blobs = getStore({ name: STORE_NAME, consistency: 'strong' })
  return {
    get: (key) => blobs.get(key, { type: 'text' }),
    set: async (key, value) => {
      await blobs.set(key, value)
    },
    delete: (key) => blobs.delete(key),
    list: async (prefix) => (await blobs.list({ prefix })).blobs.map((blob) => blob.key),
    // The mark is the entry's ETag, which Netlify checks itself when the write arrives.
    read: async (key) => {
      const entry = await blobs.getWithMetadata(key, { type: 'text' })
      if (entry === null) return { value: null, mark: null }
      if (entry.etag === undefined) throw new Error('Netlify Blobs gave no ETag for a stored value')
      return { value: entry.data, mark: entry.etag }
    },
    setIfUnchanged: async (key, value, mark) => {
      const condition = mark === null ? { onlyIfNew: true } : { onlyIfMatch: mark }
      return (await blobs.set(key, value, condition)).modified
    },
  }
}
