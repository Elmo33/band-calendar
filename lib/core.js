// All the booking rules. No storage and no HTTP here: apply() takes the current
// state and an action, and returns the next state or throws a BookingError.
// Times are Madrid wall-clock strings ("2027-01-05T19:00"), so they compare as text.

export class BookingError extends Error {}

const COLORS = ['#e5534b', '#7fa6d6', '#d9a441', '#93b06a', '#b994c9', '#d98a5f'];
const MAX_LOG = 2000;
const MAX_BOOKINGS = 5000;
const WEEKLY_AHEAD = 364; // days a weekly booking is filled in ahead; every save tops it up

export const emptyState = () => ({
  rev: 0,
  bands: [
    { id: 'a', name: 'Sweet Venom', color: COLORS[0] },
    { id: 'b', name: 'Noname', color: COLORS[1] },
  ],
  bookings: [],
  weekly: [],
  log: [],
});

const fail = (message) => { throw new BookingError(message); };
const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const newId = () => crypto.randomUUID().slice(0, 13);

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function checkDate(value) {
  if (!/^20\d\d-\d\d-\d\d$/.test(value ?? '')) fail('Pick a date.');
  const time = Date.parse(value + 'T00:00:00Z');
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) fail('That date does not exist.');
  return value;
}

function checkTime(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value ?? '')) fail('Pick a start and an end time.');
  return value;
}

// An end at or before the start means the booking runs into the next day.
function span(date, from, to) {
  return { start: `${date}T${from}`, end: `${to <= from ? addDays(date, 1) : date}T${to}` };
}

const day = (stamp) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(stamp.slice(0, 10) + 'T00:00:00Z'));
const hours = (b) => (b.start.endsWith('00:00') && b.end.endsWith('00:00') ? 'all day' : `${b.start.slice(11)}–${b.end.slice(11)}`);
const when = (b) => `${day(b.start)}, ${hours(b)}`;

// A confirmed booking locks its time. Holds may overlap each other.
function checkFree(state, booking) {
  const clash = state.bookings.find((o) => !o.cancelled && o.status === 'confirmed' && o.id !== booking.id
    && o.start < booking.end && booking.start < o.end);
  if (clash) {
    const band = state.bands.find((b) => b.id === clash.band)?.name;
    fail(`${band} already has ${when(clash)} confirmed.`);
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
  if (!state.bands.some((b) => b.id === a.band)) fail('Pick a band.');
  return {
    band: a.band,
    status: a.status === 'hold' ? 'hold' : 'confirmed',
    note: text(a.note, 200),
    ...span(checkDate(a.date), checkTime(a.from), checkTime(a.to)),
  };
}

function describeChange(state, old, now) {
  const name = (id) => state.bands.find((b) => b.id === id)?.name;
  const parts = [];
  if (old.band !== now.band) parts.push(`band ${name(old.band)} → ${name(now.band)}`);
  if (old.start !== now.start || old.end !== now.end) parts.push(`${when(old)} → ${when(now)}`);
  if (old.status !== now.status) parts.push(now.status === 'confirmed' ? 'now confirmed' : 'back to on hold');
  if (old.note !== now.note) parts.push(now.note ? `note: ${now.note}` : 'note removed');
  return parts.join('; ');
}

export function apply(current, action, at = new Date().toISOString()) {
  const state = structuredClone(current);
  state.weekly ??= [];
  const by = text(action.by, 40);
  if (!by) fail('Add your name so the history shows who did it.');
  const log = (act, band, detail, skipped) => state.log.push({ at, by, act, band, detail, ...(skipped?.length && { skipped }) });
  const weeklyText = (skipped) => `, every week${skipped.length ? ` (${skipped.length} already taken and skipped)` : ''}`;
  const find = (id) => state.bookings.find((b) => b.id === id) ?? fail('That booking no longer exists.');

  switch (action.type) {
    case 'add': {
      if (state.bookings.length >= MAX_BOOKINGS) fail('The calendar is full.');
      const booking = { id: newId(), ...readFields(state, action), series: null, by, at };
      checkFree(state, booking);
      state.bookings.push(booking);
      const skipped = action.weekly ? startWeekly(state, booking, at) : [];
      log(booking.status === 'hold' ? 'held' : 'booked', booking.band, `${when(booking)}${action.weekly ? weeklyText(skipped) : ''}`, skipped);
      break;
    }
    case 'edit': {
      const booking = find(action.id);
      if (booking.cancelled) fail('That booking was cancelled. Restore it first.');
      const next = { ...booking, ...readFields(state, action) };
      const change = describeChange(state, booking, next);
      const repeat = action.weekly && !booking.series;
      if (!change && !repeat) return current;
      if (next.start !== booking.start || next.end !== booking.end || next.status !== booking.status) checkFree(state, next);
      Object.assign(booking, next);
      const skipped = repeat ? startWeekly(state, booking, at) : [];
      log('changed', next.band, `${when(next)}${change ? ` (${change})` : ''}${repeat ? weeklyText(skipped) : ''}`, skipped);
      break;
    }
    case 'cancel': {
      const booking = find(action.id);
      const later = action.scope === 'later' && booking.series;
      const gone = state.bookings.filter((b) => !b.cancelled
        && (b.id === booking.id || (later && b.series === booking.series && b.start >= booking.start)));
      if (!gone.length) fail('That booking was already cancelled.');
      gone.forEach((b) => { b.cancelled = true; });
      if (later) state.weekly = state.weekly.filter((w) => w.id !== booking.series);
      log('cancelled', booking.band, `${when(booking)}${later ? ' and every week after it' : ''}`);
      break;
    }
    case 'restore': {
      const booking = find(action.id);
      if (!booking.cancelled) fail('That booking is already active.');
      checkFree(state, booking);
      delete booking.cancelled;
      log('restored', booking.band, when(booking));
      break;
    }
    case 'band': {
      const name = text(action.name, 40);
      if (!name) fail('Type a band name.');
      if (state.bands.some((b) => b.id !== action.id && b.name.toLowerCase() === name.toLowerCase())) fail('Another band already has that name.');
      if (action.id) {
        const band = state.bands.find((b) => b.id === action.id) ?? fail('Pick a band.');
        if (band.name === name) return current;
        log('renamed', band.id, `${band.name} → ${name}`);
        band.name = name;
      } else {
        if (state.bands.length >= COLORS.length) fail(`There is room for ${COLORS.length} bands.`);
        const band = { id: newId(), name, color: COLORS.find((c) => !state.bands.some((b) => b.color === c)) };
        state.bands.push(band);
        log('added', band.id, `${name} joined the calendar`);
      }
      break;
    }
    default:
      fail('Unknown action.');
  }

  fillWeekly(state, at);
  state.log = state.log.slice(-MAX_LOG);
  state.rev += 1;
  return state;
}
