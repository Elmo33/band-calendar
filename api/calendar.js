import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { makeHandler } from '../lib/handler.js';

// Preview deployments get their own file, so trying things out never touches real bookings.
const PATH = process.env.VERCEL_ENV === 'production' ? 'bookings.json' : 'preview.json';
// The private store's own key. Without it the library would pick whichever store BLOB_STORE_ID names.
const access = () => ({ access: 'private', token: process.env.BLOB_READ_WRITE_TOKEN });

const store = {
  async read() {
    // A compressed reply carries a weak tag (W/"…"), which a conditional save never matches.
    const found = await get(PATH, { ...access(), useCache: false, headers: { 'accept-encoding': 'identity' } });
    if (!found?.stream) return null;
    return { state: await new Response(found.stream).json(), tag: found.blob.etag.replace(/^W\//, '') };
  },
  // Saves only if nobody saved since we read, so two bands can't take the same time.
  async write(state, tag) {
    try {
      await put(PATH, JSON.stringify(state), {
        ...access(), addRandomSuffix: false, contentType: 'application/json',
        ...(tag ? { ifMatch: tag } : { allowOverwrite: false }),
      });
      return true;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) { console.warn('Someone saved first, trying again', tag); return false; }
      if (!tag && await store.read()) return false;
      throw error;
    }
  },
};

export const { GET, POST } = makeHandler(store);
