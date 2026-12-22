const API = '/api/calendar';
const $ = (id) => document.getElementById(id);
const main = $('main');

let state = null;
let tab = 'calendar';
let selected = today();
let month = selected.slice(0, 7);
let filter = 'all';
let showPast = false;
let editing = null;
let editingBand = null;
let lastUse = Date.now();

// ---------- small helpers ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === 'onclick') el.addEventListener('click', value);
    else if (key === 'color') el.style.setProperty('--c', value);
    else if (key === 'style') Object.assign(el.style, value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined));
  return el;
}

// Everyone sees Madrid time, whatever their phone is set to.
function madrid(date) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(date).replace(' ', 'T');
}
function today() { return madrid(new Date()).slice(0, 10); }
function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
const format = (date, options) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
const longDay = (date) => format(date, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = (date) => format(date, { weekday: 'short', day: 'numeric', month: 'short' });
const monthName = (date) => format(date, { month: 'long', year: 'numeric' });
const band = (id) => state.bands.find((b) => b.id === id) ?? { name: 'Unknown band', color: '#a49d90' };
const isAllDay = (b) => b.start.endsWith('00:00') && b.end.endsWith('00:00');
const hours = (b) => (isAllDay(b) ? 'All day' : `${b.start.slice(11)}–${b.end.slice(11)}`);
const memory = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};

// The part of each active booking that falls on this date, in minutes from midnight.
function piecesOn(date) {
  const from = `${date}T00:00`; const to = `${addDays(date, 1)}T00:00`;
  const minutes = (stamp) => Number(stamp.slice(11, 13)) * 60 + Number(stamp.slice(14, 16));
  return state.bookings
    .filter((b) => !b.cancelled && b.start < to && b.end > from)
    .sort((x, y) => (x.start < y.start ? -1 : 1))
    .map((b) => ({ b, start: b.start <= from ? 0 : minutes(b.start), end: b.end >= to ? 1440 : minutes(b.end) }));
}
const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// ---------- talking to the server ----------

function notice(message, info = false) {
  $('notice').textContent = message; $('notice').hidden = !message;
  $('notice').classList.toggle('info', info);
}

// Replies can arrive out of order, so an older copy never replaces a newer one.
function accept(next) {
  if (state && next.rev <= state.rev) return;
  state = next;
  render();
}

async function load() {
  try {
    const reply = await fetch(API);
    if (!reply.ok) throw new Error();
    accept(await reply.json());
    if (!$('notice').classList.contains('info')) notice('');
  } catch {
    notice('Can’t reach the calendar right now. It will try again by itself.');
  }
}

async function send(action) {
  memory.set('name', action.by);
  let reply; let body;
  try {
    reply = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) });
    body = await reply.json();
  } catch {
    throw new Error('That was not saved. Check your connection and try again.');
  }
  if (!reply.ok) {
    if (body.state) accept(body.state);
    throw new Error(body.error ?? 'That was not saved. Try again.');
  }
  accept(body);
}

// ---------- views ----------

function render() {
  $('bands').replaceChildren(
    ...state.bands.map((b) => h('button', { color: b.color, title: 'Rename', onclick: () => openBand(b) }, h('span', { class: 'dot' }), b.name)),
    h('button', { class: 'add', onclick: () => openBand(null) }, 'Add a band'),
  );
  document.querySelectorAll('#tabs button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const focused = document.activeElement?.dataset?.key;
  main.replaceChildren({ calendar: calendarView, list: listView, history: historyView }[tab]());
  if (focused) main.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

function calendarView() {
  const first = `${month}-01`;
  const lead = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const nextMonth = addDays(first, 32).slice(0, 7);
  const length = Number(addDays(`${nextMonth}-01`, -1).slice(8));
  const cells = Math.ceil((lead + length) / 7) * 7;
  const go = (target) => { month = target; selected = target === today().slice(0, 7) ? today() : `${target}-01`; render(); };

  return h('div', { class: 'cal' },
    h('section', {},
      h('div', { class: 'bar' },
        h('h2', {}, monthName(first)),
        h('button', { 'data-key': 'now', onclick: () => go(today().slice(0, 7)) }, 'Today'),
        h('button', { class: 'arrow', 'data-key': 'prev', 'aria-label': 'Previous month', onclick: () => go(addDays(first, -1).slice(0, 7)) }, '‹'),
        h('button', { class: 'arrow', 'data-key': 'next', 'aria-label': 'Next month', onclick: () => go(nextMonth) }, '›')),
      h('div', { class: 'week', 'aria-hidden': 'true' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', {}, d))),
      h('div', { class: 'month' }, Array.from({ length: cells }, (_, i) => dayCell(addDays(first, i - lead)))),
      h('p', { class: 'key' },
        h('span', {}, h('i', { class: 'none' }), 'Free'),
        h('span', {}, h('i'), 'Confirmed'),
        h('span', {}, h('i', { class: 'hold' }), 'On hold'),
        h('span', {}, 'Each strip is one day, midnight to midnight. The line marks noon.'))),
    dayPanel());
}

function dayCell(date) {
  const pieces = piecesOn(date);
  const label = pieces.length ? pieces.map(({ b }) => `${band(b.band).name} ${hours(b)}${b.status === 'hold' ? ' on hold' : ''}`).join(', ') : 'free';
  return h('button', {
    class: `day${date.slice(0, 7) === month ? '' : ' out'}${date === today() ? ' today' : ''}`,
    'data-key': date, 'aria-pressed': String(date === selected), 'aria-label': `${longDay(date)}: ${label}`,
    onclick: () => { selected = date; render(); },
  },
  h('span', { class: 'num' }, String(Number(date.slice(8)))),
  h('span', { class: 'track' }, pieces.map((p, i) => {
    // Overlapping holds share the strip, one above the other.
    const meets = (o) => o !== p && o.start < p.end && p.start < o.end;
    const lane = !pieces.some(meets) ? '' : pieces.slice(0, i).some(meets) ? 'lower' : 'upper';
    return h('i', {
      color: band(p.b.band).color, class: `${p.b.status === 'hold' ? 'hold ' : ''}${lane}`,
      style: { left: `${p.start / 14.4}%`, width: `${(p.end - p.start) / 14.4}%` },
    });
  })),
  pieces.slice(0, 2).map(({ b, start }) => h('span', { class: 'chip', color: band(b.band).color }, `${isAllDay(b) ? 'All day' : clock(start)} ${band(b.band).name}`)),
  pieces.length > 2 ? h('span', { class: 'more' }, `${pieces.length - 2} more`) : null);
}

function dayPanel() {
  const pieces = piecesOn(selected);
  const slots = [];
  let cursor = 0;
  const free = (from, to) => slots.push(h('li', { class: 'slot free' },
    h('time', {}, clock(from)),
    h('button', { 'data-key': `free${from}`, onclick: () => openBooking(null, suggest(from, to)) },
      from === 0 && to === 1440 ? 'Free all day. Book it' : `Free until ${to === 1440 ? 'midnight' : clock(to)}. Book it`)));
  for (const { b, start, end } of pieces) {
    if (start > cursor) free(cursor, start);
    slots.push(h('li', { class: `slot taken${b.status === 'hold' ? ' onhold' : ''}`, color: band(b.band).color },
      h('time', {}, clock(start)),
      h('button', { 'data-key': b.id, onclick: () => openBooking(b) },
        h('b', { class: 'wrapany' }, band(b.band).name),
        h('span', { class: 'wrapany' }, `${hours(b)}${b.series ? ', every week' : ''}${b.status === 'hold' ? ', on hold' : ''}`, b.note ? h('br') : null, b.note || null))));
    cursor = Math.max(cursor, end);
  }
  if (cursor < 1440) free(cursor, 1440);
  return h('section', { class: 'panel' }, h('h3', {}, longDay(selected)), h('ul', { class: 'slots' }, slots));
}

// Offers an evening slot when the free time allows it.
function suggest(from, to) {
  const start = from <= 1140 && to > 1140 ? 1140 : from;
  return { from: clock(start), to: clock(Math.min(start + 180, to) % 1440) };
}

function listView() {
  const now = madrid(new Date());
  const items = state.bookings
    .filter((b) => (showPast ? b.end <= now : b.end > now && !b.cancelled) && (filter === 'all' || b.band === filter))
    .sort((x, y) => (x.start < y.start ? -1 : 1) * (showPast ? -1 : 1));
  const toggle = (text, on, onclick) => h('button', { 'data-key': text, 'aria-pressed': String(on), onclick }, text);
  const out = h('section', {},
    h('div', { class: 'filters' },
      toggle('Upcoming', !showPast, () => { showPast = false; render(); }),
      toggle('Past', showPast, () => { showPast = true; render(); }),
      h('span', { style: { width: '12px' } }),
      toggle('Every band', filter === 'all', () => { filter = 'all'; render(); }),
      state.bands.map((b) => toggle(b.name, filter === b.id, () => { filter = b.id; render(); }))));
  let heading = '';
  let rows;
  for (const b of items) {
    const name = monthName(b.start.slice(0, 10));
    if (name !== heading) { heading = name; rows = h('ul', { class: 'rows' }); out.append(h('h3', { class: 'month-name' }, name), rows); }
    rows.append(h('li', { class: `row-item${b.cancelled ? ' gone' : ''}` },
      h('span', { class: 'dot', color: band(b.band).color }),
      h('b', {}, shortDay(b.start.slice(0, 10))),
      h('span', {}, hours(b)),
      h('span', { class: 'wrapany' }, `${band(b.band).name}${b.status === 'hold' ? ' (on hold)' : ''}${b.cancelled ? ' (cancelled)' : ''}`,
        b.note ? h('span', { class: 'tag' }, ` ${b.note}`) : null),
      b.cancelled ? h('span') : h('button', { 'data-key': b.id, onclick: () => openBooking(b) }, 'Edit')));
  }
  if (!items.length) out.append(h('p', { class: 'empty' }, showPast ? 'No past bookings yet. They move here once they are over.' : 'Nothing booked yet. Use New booking to add the first one.'));
  return out;
}

function historyView() {
  const now = madrid(new Date());
  const cancelled = state.bookings.filter((b) => b.cancelled && b.end > now).sort((x, y) => (x.start < y.start ? -1 : 1));
  const out = h('section', { class: 'log' }, h('h2', {}, 'Who changed what'));
  if (!state.log.length) out.append(h('p', { class: 'empty' }, 'Every booking, change and cancellation will be listed here.'));
  out.append(h('ul', { class: 'rows' }, state.log.toReversed().slice(0, 300).map((e) => {
    const at = madrid(new Date(e.at));
    return h('li', { class: 'row-item' },
      h('span', { class: 'dot', color: band(e.band).color }),
      h('span', { class: 'tag' }, `${shortDay(at.slice(0, 10))}, ${at.slice(11)}`),
      h('span', { class: 'wrapany' }, h('b', {}, `${e.by} ${e.act} ${e.act === 'renamed' || e.act === 'added' ? 'a band' : `for ${band(e.band).name}`}`), e.detail));
  })));
  if (cancelled.length) {
    out.append(h('h3', { class: 'month-name' }, 'Cancelled, but still to come'), h('ul', { class: 'rows' }, cancelled.map((b) => h('li', { class: 'row-item' },
      h('span', { class: 'dot', color: band(b.band).color }),
      h('span', {}, `${shortDay(b.start.slice(0, 10))}, ${hours(b)}`),
      h('span', {}, `${band(b.band).name} `, h('button', {
        'data-key': `r${b.id}`,
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try { await send({ type: 'restore', id: b.id, by: memory.get('name') || 'Someone' }); } catch (error) { button.disabled = false; button.after(h('p', { class: 'error', role: 'alert' }, error.message)); }
        },
      }, 'Restore'))))));
  }
  return out;
}

// ---------- booking dialog ----------

const form = $('bookingForm');

function showError(target, message) {
  const el = target.querySelector('.error');
  el.textContent = message; el.hidden = !message;
  if (message) el.scrollIntoView({ block: 'nearest' });
}

function openBooking(booking, slot = { from: '19:00', to: '22:00' }) {
  if (!state) return;
  editing = booking;
  form.reset();
  showError(form, '');
  const chosen = booking?.band ?? (state.bands.some((b) => b.id === memory.get('band')) ? memory.get('band') : null);
  $('bandChoice').replaceChildren(...state.bands.map((b) => {
    const input = h('input', { type: 'radio', name: 'band', value: b.id });
    input.checked = b.id === chosen;
    return h('label', { color: b.color }, input, h('span', {}, h('span', { class: 'dot' }), b.name));
  }));
  $('bookingTitle').textContent = booking ? 'Edit booking' : 'New booking';
  $('save').textContent = booking ? 'Save changes' : 'Book it';
  $('weeklyRow').hidden = Boolean(booking?.series);
  const f = form.elements;
  f.date.value = booking ? booking.start.slice(0, 10) : selected;
  f.from.value = booking ? booking.start.slice(11) : slot.from;
  f.to.value = booking ? booking.end.slice(11) : slot.to;
  f.allDay.checked = Boolean(booking && isAllDay(booking));
  f.hold.checked = booking?.status === 'hold';
  f.note.value = booking?.note ?? '';
  f.by.value = memory.get('name') ?? '';
  // Your name is asked once, then tucked away with the other extras.
  if (f.by.value) $('nameSlot').append($('nameRow')); else $('more').before($('nameRow'));
  $('more').open = Boolean(booking && (f.allDay.checked || f.hold.checked || f.note.value));
  const drop = (label, scope) => h('button', { type: 'button', class: 'danger', onclick: () => submit({ type: 'cancel', id: booking.id, scope, by: f.by.value }) }, label);
  $('cancelButtons').replaceChildren(...(booking ? [drop(booking.series ? 'Cancel this week' : 'Cancel booking', 'one')] : []), ...(booking?.series ? [drop('Cancel every week from here', 'later')] : []));
  hints();
  $('bookingDialog').showModal();
}

function hints() {
  const f = form.elements;
  $('times').hidden = f.allDay.checked;
  $('nextDay').hidden = f.allDay.checked || !f.from.value || !f.to.value || f.to.value > f.from.value;
  $('weeklyHint').textContent = /^\d{4}-\d\d-\d\d$/.test(f.date.value)
    ? `Books every ${format(f.date.value, { weekday: 'long' })} until someone cancels it.` : '';
}
form.addEventListener('input', hints);

async function submit(action, target = form, dialog = $('bookingDialog')) {
  const buttons = target.querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  showError(target, '');
  try {
    await send(action);
    dialog.close();
    const skipped = action.weekly ? state.log.at(-1)?.skipped : null;
    if (skipped) {
      notice(`Booked every week. Already taken, so skipped: ${skipped.slice(0, 6).map(shortDay).join(', ')}${skipped.length > 6 ? ` and ${skipped.length - 6} more` : ''}.`, true);
      setTimeout(() => notice(''), 12000);
    }
  } catch (error) {
    showError(target, error.message);
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const f = form.elements;
  if (f.band.value) memory.set('band', f.band.value);
  if (/^\d{4}-\d\d-\d\d$/.test(f.date.value)) { selected = f.date.value; month = selected.slice(0, 7); }
  submit({
    type: editing ? 'edit' : 'add', id: editing?.id,
    band: f.band.value, date: f.date.value,
    from: f.allDay.checked ? '00:00' : f.from.value, to: f.allDay.checked ? '00:00' : f.to.value,
    status: f.hold.checked ? 'hold' : 'confirmed', note: f.note.value, by: f.by.value,
    weekly: f.weekly.checked && !editing?.series,
  });
});

// ---------- band dialog ----------

function openBand(target) {
  editingBand = target;
  const f = $('bandForm');
  f.reset(); showError(f, '');
  $('bandTitle').textContent = target ? 'Rename band' : 'Add a band';
  f.elements.name.value = target?.name ?? '';
  f.elements.by.value = memory.get('name') ?? '';
  $('bandDialog').showModal();
  f.elements.name.select();
}
$('bandForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.currentTarget;
  submit({ type: 'band', id: editingBand?.id, name: f.elements.name.value, by: f.elements.by.value }, f, $('bandDialog'));
});

// ---------- start ----------

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
$('tabs').addEventListener('click', (event) => { if (event.target.dataset.tab && state) { tab = event.target.dataset.tab; render(); } });
$('new').addEventListener('click', () => openBooking(null));
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { lastUse = Date.now(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastUse = Date.now(); load(); } });
// Check for the other band's changes, but not from a tab nobody has touched for ten minutes.
setInterval(() => { if (!document.hidden && Date.now() - lastUse < 600000) load(); }, 30000);
load();
