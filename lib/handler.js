import { apply, BookingError, emptyState } from './core.js';

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

// store.read() -> { state, tag } or null; store.write(state, tag) -> false if someone else saved first.
export function makeHandler(store) {
  // Storage trouble gets a readable answer; the full error goes to the server log.
  const guard = (handle) => async (request) => {
    try {
      return await handle(request);
    } catch (error) {
      console.error(error);
      return json({ error: 'The calendar can’t reach its storage right now. Try again in a minute.', cause: error?.constructor?.name }, 500);
    }
  };

  return {
    GET: guard(async () => {
      const saved = await store.read();
      // The CDN answers repeat visits for a few seconds, which keeps storage use low.
      return json(saved?.state ?? emptyState(), 200, { 'Cache-Control': 'public, max-age=0, s-maxage=10' });
    }),

    POST: guard(async (request) => {
      const raw = await request.text();
      let action = null;
      if (raw.length < 5000) { try { action = JSON.parse(raw); } catch { /* handled below */ } }
      if (!action || typeof action !== 'object') return json({ error: 'That request could not be read.' }, 400);

      for (let attempt = 0; attempt < 10; attempt += 1) {
        const saved = await store.read();
        const before = saved?.state ?? emptyState();
        let after;
        try {
          after = apply(before, action);
        } catch (error) {
          if (error instanceof BookingError) return json({ error: error.message, state: before }, 409);
          throw error;
        }
        if (after === before || await store.write(after, saved?.tag)) return json(after);
        await new Promise((r) => setTimeout(r, 100 * attempt + Math.random() * 300 * (attempt + 1)));
      }
      return json({ error: 'Someone else is saving right now. Try again.' }, 503);
    }),
  };
}
