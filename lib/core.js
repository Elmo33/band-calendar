// All the booking rules. No storage and no HTTP here: apply() takes the current
// state and an action, and returns the next state or throws a BookingError.
// Times are Madrid wall-clock strings ("2027-01-05T19:00"), so they compare as text.

// `message` is a code; the page turns it into words in the reader's language.
export class BookingError extends Error {
  constructor(code, details) { super(code); this.details = details; }
}

const COLORS = ['#b970da', '#ecc333', '#e5534b', '#7fa6d6', '#93b06a', '#d98a5f'];
const MAX_LOG = 2000;
const MAX_BOOKINGS = 5000;
const WEEKLY_AHEAD = 364; // days a weekly booking is filled in ahead; every save tops it up

export const emptyState = () => ({
  rev: 0,
  bands: [
    { id: 'a', name: 'Sweet Venom', color: COLORS[0] },
    { id: 'b', name: 'Disoriented', color: COLORS[1] },
  ],
  bookings: [],
  weekly: [],
  log: [],
});

// The two bands' colours are set here. Saved data may still hold older ones.
const own = { a: COLORS[0], b: COLORS[1] };
export const withColours = (state) => ({ ...state, bands: state.bands.map((b) => (own[b.id] ? { ...b, color: own[b.id] } : b)) });

const fail = (code, details) => { throw new BookingError(code, details); };
const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const newId = () => crypto.randomUUID().slice(0, 13);

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function checkDate(value) {
  if (!/^20\d\d-\d\d-\d\d$/.test(value ?? '')) fail('noDate');
  const time = Date.parse(value + 'T00:00:00Z');
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) fail('badDate');
  return value;
}

function checkTime(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value ?? '')) fail('noTime');
  return value;
}

// An end at or before the start means the booking runs into the next day.
function span(date, from, to) {
  return { start: `${date}T${from}`, end: `${to <= from ? addDays(date, 1) : date}T${to}` };
}

// A confirmed booking locks its time. Holds may overlap each other.
function checkFree(state, booking) {
  const clash = state.bookings.find((o) => !o.cancelled && o.status === 'confirmed' && o.id !== booking.id
    && o.start < booking.end && booking.start < o.end);
  if (clash) {
    fail('taken', { band: state.bands.find((b) => b.id === clash.band)?.name, start: clash.start, end: clash.end });
  }
}

function isFree(state, booking) {
  try { checkFree(state, booking); return true; } catch { return false; }
}

// Fills in every running weekly booking up to a year ahead. Weeks already taken are skipped.
// Returns the skipped dates per weekly booking.
function fillWeekly(state, at) {
  const horizon = addDays(at.slice(0, 10), WEEKLY_AHEAD);
  const skipped = {};
  for (const w of state.weekly) {
    for (; w.next <= horizon && state.bookings.length < MAX_BOOKINGS; w.next = addDays(w.next, 7)) {
      const booking = { id: newId(), band: w.band, status: w.status, note: w.note, ...span(w.next, w.from, w.to), series: w.id, by: w.by, at };
      if (isFree(state, booking)) state.bookings.push(booking);
      else (skipped[w.id] ??= []).push(w.next);
    }
  }
  return skipped;
}

function startWeekly(state, booking, at) {
  const { band, status, note, by, start, end } = booking;
  booking.series = newId();
  state.weekly.push({ id: booking.series, band, status, note, by, from: start.slice(11), to: end.slice(11), next: addDays(start.slice(0, 10), 7) });
  return fillWeekly(state, at)[booking.series] ?? [];
}

function readFields(state, a) {
  if (!state.bands.some((b) => b.id === a.band)) fail('noBand');
  return {
    band: a.band,
    status: a.status === 'hold' ? 'hold' : 'confirmed',
    note: text(a.note, 200),
    ...span(checkDate(a.date), checkTime(a.from), checkTime(a.to)),
  };
}

const time = ({ start, end }) => ({ start, end });
const day = (booking) => booking.start.slice(0, 10);
const madridDay = (at) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', dateStyle: 'short' }).format(new Date(at));

// Gives every week still to come the same band, time, status and note as `next`, on next's weekday.
// Past and cancelled weeks stay as they are, and so does a week whose new time is already taken.
// Returns the dates left as they were, or null when nothing changed.
function editSeries(state, booking, next, at) {
  const today = madridDay(at);
  const weeksFrom = (date) => Math.round((Date.parse(date) - Date.parse(day(booking))) / 604800000);
  const moved = (date) => addDays(day(next), weeksFrom(date) * 7);
  const { band, status, note } = next;
  const from = next.start.slice(11); const to = next.end.slice(11);

  const weeks = state.bookings
    .filter((b) => !b.cancelled && b.series === booking.series && (b.id === booking.id || day(b) >= today))
    .map((old) => ({ old, now: { ...old, band, status, note, ...span(moved(day(old)), from, to) } }));
  const others = state.bookings.filter((b) => !weeks.some((w) => w.old === b));
  // A week that stays put can be in the way of another one, so repeat until nothing more stays.
  let stuck;
  do {
    stuck = false;
    for (const w of weeks) {
      if (w.kept) continue;
      const rest = [...others, ...weeks.filter((o) => o !== w).map((o) => (o.kept ? o.old : o.now))];
      if (w.old === booking) checkFree({ ...state, bookings: rest }, w.now);
      else if (!isFree({ ...state, bookings: rest }, w.now)) { w.kept = true; stuck = true; }
    }
  } while (stuck);

  const series = state.weekly.find((w) => w.id === booking.series);
  const plan = { band, status, note, from, to, ...(series && { next: moved(series.next) }) };
  const same = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);
  if (weeks.every((w) => w.kept || same(w.old, w.now)) && (!series || same(series, plan))) return null;
  for (const w of weeks) if (!w.kept) Object.assign(w.old, w.now);
  if (series) Object.assign(series, plan);
  return weeks.filter((w) => w.kept).map((w) => day(w.old));
}

// What an edit changed, or null. The page puts it into words.
function changes(state, old, now) {
  const found = {};
  if (old.band !== now.band) found.band = state.bands.find((b) => b.id === old.band)?.name;
  if (old.start !== now.start || old.end !== now.end) found.time = time(old);
  if (old.status !== now.status) found.status = now.status;
  if (old.note !== now.note) found.note = now.note;
  return Object.keys(found).length ? found : null;
}

export function apply(current, action, at = new Date().toISOString()) {
  const state = structuredClone(current);
  state.weekly ??= [];
  const by = text(action.by, 40);
  if (!by) fail('noName');
  const log = (act, band, details) => state.log.push({ at, by, act, band, ...details });
  const find = (id) => state.bookings.find((b) => b.id === id) ?? fail('gone');

  switch (action.type) {
    case 'add': {
      if (state.bookings.length >= MAX_BOOKINGS) fail('full');
      const booking = { id: newId(), ...readFields(state, action), series: null, by, at };
      checkFree(state, booking);
      state.bookings.push(booking);
      const skipped = action.weekly ? startWeekly(state, booking, at) : [];
      log(booking.status === 'hold' ? 'held' : 'booked', booking.band, { ...time(booking), ...(action.weekly && { weekly: true, skipped }) });
      break;
    }
    case 'edit': {
      const booking = find(action.id);
      if (booking.cancelled) fail('wasCancelled');
      const next = { ...booking, ...readFields(state, action) };
      const change = changes(state, booking, next);
      if (action.scope === 'all' && booking.series) {
        const kept = editSeries(state, booking, next, at);
        if (!kept) return current;
        log('changed', next.band, { ...time(next), ...(change && { change }), weekly: true, kept });
        break;
      }
      const repeat = action.weekly && !booking.series;
      if (!change && !repeat) return current;
      if (next.start !== booking.start || next.end !== booking.end || next.status !== booking.status) checkFree(state, next);
      Object.assign(booking, next);
      const skipped = repeat ? startWeekly(state, booking, at) : [];
      log('changed', next.band, { ...time(next), ...(change && { change }), ...(repeat && { weekly: true, skipped }) });
      break;
    }
    case 'cancel': {
      const booking = find(action.id);
      const later = action.scope === 'later' && booking.series;
      const gone = state.bookings.filter((b) => !b.cancelled
        && (b.id === booking.id || (later && b.series === booking.series && b.start >= booking.start)));
      if (!gone.length) fail('alreadyCancelled');
      gone.forEach((b) => { b.cancelled = true; });
      if (later) state.weekly = state.weekly.filter((w) => w.id !== booking.series);
      log('cancelled', booking.band, { ...time(booking), ...(later && { later: true }) });
      break;
    }
    case 'restore': {
      const booking = find(action.id);
      if (!booking.cancelled) fail('notCancelled');
      checkFree(state, booking);
      delete booking.cancelled;
      log('restored', booking.band, time(booking));
      break;
    }
    case 'band': {
      const name = text(action.name, 40);
      if (!name) fail('noBandName');
      if (state.bands.some((b) => b.id !== action.id && b.name.toLowerCase() === name.toLowerCase())) fail('bandExists');
      if (action.id) {
        const band = state.bands.find((b) => b.id === action.id) ?? fail('noBand');
        if (band.name === name) return current;
        log('renamed', band.id, { oldName: band.name, name });
        band.name = name;
      } else {
        if (state.bands.length >= COLORS.length) fail('bandLimit', { max: COLORS.length });
        const band = { id: newId(), name, color: COLORS.find((c) => !state.bands.some((b) => b.color === c)) };
        state.bands.push(band);
        log('added', band.id, { name });
      }
      break;
    }
    default:
      fail('other');
  }

  fillWeekly(state, at);
  state.log = state.log.slice(-MAX_LOG);
  state.rev += 1;
  return state;
}
