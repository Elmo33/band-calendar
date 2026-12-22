// All the booking rules. No storage and no HTTP here: apply() takes the current
// state and an action, and returns the next state or throws a BookingError.
// Times are Madrid wall-clock strings ("2027-01-05T19:00"), so they compare as text.

export class BookingError extends Error {}

const COLORS = ['#e5534b', '#7fa6d6', '#d9a441', '#93b06a', '#b994c9', '#d98a5f'];
const KINDS = ['Rehearsal', 'Gig', 'Recording', 'Other'];
const MAX_LOG = 2000;
const MAX_BOOKINGS = 5000;

export const emptyState = () => ({
  rev: 0,
  bands: [
    { id: 'a', name: 'Sweet Venom', color: COLORS[0] },
    { id: 'b', name: 'Noname', color: COLORS[1] },
  ],
  bookings: [],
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

function readFields(state, a) {
  if (!state.bands.some((b) => b.id === a.band)) fail('Pick a band.');
  return {
    band: a.band,
    kind: KINDS.includes(a.kind) ? a.kind : 'Other',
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
  if (old.kind !== now.kind) parts.push(`${old.kind} → ${now.kind}`);
  if (old.note !== now.note) parts.push(now.note ? `note: ${now.note}` : 'note removed');
  return parts.join('; ');
}

export function apply(current, action, at = new Date().toISOString()) {
  const state = structuredClone(current);
  const by = text(action.by, 40);
  if (!by) fail('Add your name so the history shows who did it.');
  const log = (act, band, detail) => state.log.push({ at, by, act, band, detail });
  const find = (id) => state.bookings.find((b) => b.id === id) ?? fail('That booking no longer exists.');

  switch (action.type) {
    case 'add': {
      const fields = readFields(state, action);
      const dates = [action.date];
      if (action.repeatUntil) {
        checkDate(action.repeatUntil);
        if (action.repeatUntil < action.date) fail('The repeat ends before the first date.');
        for (let d = addDays(action.date, 7); d <= action.repeatUntil; d = addDays(d, 7)) dates.push(d);
        if (dates.length > 53) fail('A weekly booking can run for one year at most.');
      }
      if (state.bookings.length + dates.length > MAX_BOOKINGS) fail('The calendar is full.');
      const series = dates.length > 1 ? newId() : null;
      const made = dates.map((d) => ({ id: newId(), ...fields, ...span(d, action.from, action.to), series, by, at }));
      made.forEach((b) => checkFree(state, b));
      state.bookings.push(...made);
      const extra = series ? `, weekly until ${day(made.at(-1).start)} (${made.length} dates)` : '';
      log(fields.status === 'hold' ? 'held' : 'booked', fields.band, `${fields.kind}, ${when(made[0])}${extra}`);
      break;
    }
    case 'edit': {
      const booking = find(action.id);
      if (booking.cancelled) fail('That booking was cancelled. Restore it first.');
      const next = { ...booking, ...readFields(state, action) };
      const change = describeChange(state, booking, next);
      if (!change) return current;
      if (next.start !== booking.start || next.end !== booking.end || next.status !== booking.status) checkFree(state, next);
      Object.assign(booking, next);
      log('changed', next.band, `${next.kind}, ${when(next)} (${change})`);
      break;
    }
    case 'cancel': {
      const booking = find(action.id);
      const later = action.scope === 'later' && booking.series;
      const gone = state.bookings.filter((b) => !b.cancelled
        && (b.id === booking.id || (later && b.series === booking.series && b.start >= booking.start)));
      if (!gone.length) fail('That booking was already cancelled.');
      gone.forEach((b) => { b.cancelled = true; });
      log('cancelled', booking.band, `${booking.kind}, ${when(booking)}${gone.length > 1 ? ` and ${gone.length - 1} later dates` : ''}`);
      break;
    }
    case 'restore': {
      const booking = find(action.id);
      if (!booking.cancelled) fail('That booking is already active.');
      checkFree(state, booking);
      delete booking.cancelled;
      log('restored', booking.band, `${booking.kind}, ${when(booking)}`);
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

  state.log = state.log.slice(-MAX_LOG);
  state.rev += 1;
  return state;
}
