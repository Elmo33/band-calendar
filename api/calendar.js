import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { makeHandler } from '../lib/handler.js';

const PATH = 'calendar.json';

const store = {
  async read() {
    const found = await get(PATH, { access: 'private', useCache: false });
    if (!found?.stream) return null;
    return { state: await new Response(found.stream).json(), tag: found.blob.etag };
  },
  // Saves only if nobody saved since we read, so two bands can't take the same time.
  async write(state, tag) {
    try {
      await put(PATH, JSON.stringify(state), {
        access: 'private', addRandomSuffix: false, contentType: 'application/json',
        ...(tag ? { ifMatch: tag } : { allowOverwrite: false }),
      });
      return true;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) return false;
      if (!tag && await store.read()) return false;
      throw error;
    }
  },
};

export const { GET, POST } = makeHandler(store);
