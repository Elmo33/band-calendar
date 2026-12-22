# Band calendar

A shared booking calendar for bands: which hours are free, which are taken, by which band, and a history of who changed what.

There is no login. Anyone with the link can add, change or cancel bookings.

- **Confirmed** locks the time, so nobody can book over it.
- **On hold** shows a band wants the time. Holds can overlap, and a confirmed booking can still take the time.
- A booking can repeat every week until someone cancels it. Weeks already taken are skipped. The calendar shows it a year ahead, and every save adds the next weeks.
- All times are Madrid time.
- The page is in Spanish. A button switches it to English, and each device remembers its choice. All the words are in `public/text.js`.

## Run it on your computer

Needs Node 20 or newer.

    npm install
    npm run dev     # http://localhost:4300, bookings are lost when it stops
    npm test

## Put it online with Vercel

1. Import this repository as a new Vercel project. The default settings work.
2. In the project, open Storage, create a **private** Blob store and connect it to the project. The site uses the `BLOB_READ_WRITE_TOKEN` variable that this adds.
3. Redeploy, so the site picks up the storage.

## Where things are

- `public/`: the page
- `api/calendar.js`: reads and saves the bookings, kept as one JSON file in Vercel Blob
- `lib/core.js`: the booking rules
