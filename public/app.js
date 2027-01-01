import { texts } from './text.js';

const API = '/api/calendar';
const $ = (id) => document.getElementById(id);
const main = $('main');

const memory = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};

// Spanish unless this device chose English.
let language = memory.get('language') === 'en' ? 'en' : 'es';
let t = texts[language];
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
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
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
const format = (date, options) => new Intl.DateTimeFormat(t.locale, { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const longDay = (date) => capital(format(date, { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDay = (date) => format(date, { weekday: 'short', day: 'numeric', month: 'short' });
const yearDay = (date) => format(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const monthName = (date) => capital(format(date, { month: 'long', year: 'numeric' }));
const band = (id) => state.bands.find((b) => b.id === id) ?? { name: t.unknownBand, color: '#a49d90' };
const isAllDay = (b) => b.start.endsWith('00:00') && b.end.endsWith('00:00');
const hours = (b) => (isAllDay(b) ? t.allDay : `${b.start.slice(11)}–${b.end.slice(11)}`);
const when = (b) => `${yearDay(b.start.slice(0, 10))}, ${isAllDay(b) ? t.allDay.toLowerCase() : hours(b)}`;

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
    notice(t.errors.load);
  }
}

async function send(action) {
  memory.set('name', action.by);
  let reply; let body;
  try {
    reply = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) });
    body = await reply.json();
  } catch {
    throw new Error(t.errors.offline);
  }
  if (!reply.ok) {
    if (body.state) accept(body.state);
    const words = t.errors[body.code] ?? t.errors.other;
    throw new Error(typeof words === 'function' ? words({ ...body.details, when: body.details.start && when(body.details) }) : words);
  }
  accept(body);
}

// ---------- views ----------

function render() {
  $('bands').replaceChildren(
    ...state.bands.map((b) => h('button', { color: b.color, title: t.renameBand, onclick: () => openBand(b) }, h('span', { class: 'dot' }), logo(b), b.name)),
    h('button', { class: 'add', onclick: () => openBand(null) }, t.addBand),
  );
  document.querySelectorAll('#tabs button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const focused = document.activeElement?.dataset?.key;
  main.replaceChildren({ calendar: calendarView, list: listView, history: historyView }[tab]());
  if (focused) main.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

// "19–22" rather than "19:00–22:00": short enough to sit inside a phone-sized day.
const shortClock = (time) => time.replace(':00', '').replace(/^0(?=\d)/, '');
const shortHours = (b) => (isAllDay(b) ? t.allDay : `${shortClock(b.start.slice(11))}–${shortClock(b.end.slice(11))}`);
const spoken = ({ b }) => `${band(b.band).name} ${hours(b)}${b.status === 'hold' ? ` ${t.onHold.toLowerCase()}` : ''}`;
// The end of a late night belongs to the evening before, so it does not mark the next day as booked.
const isTail = (p, date) => p.b.start.slice(0, 10) < date && p.end <= 360;

const logo = (b) => (b.logo ? h('img', { class: 'logo', src: b.logo, alt: '' }) : null);

const calendarView = () => (document.documentElement.dataset.look === 'week' ? weekView() : monthView());

const key = () => h('p', { class: 'key' },
  h('span', {}, h('i'), t.confirmed),
  h('span', {}, h('i', { class: 'hold' }), t.onHold),
  h('span', {}, h('i', { class: 'none' }), t.free));

// ---------- version A: the month, booked days filled in ----------

function monthView() {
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
        h('button', { 'data-key': 'now', onclick: () => go(today().slice(0, 7)) }, t.today),
        h('button', { class: 'arrow', 'data-key': 'prev', 'aria-label': t.previousMonth, onclick: () => go(addDays(first, -1).slice(0, 7)) }, '‹'),
        h('button', { class: 'arrow', 'data-key': 'next', 'aria-label': t.nextMonth, onclick: () => go(nextMonth) }, '›')),
      h('div', { class: 'week', 'aria-hidden': 'true' }, t.weekdays.map((d) => h('span', {}, d))),
      h('div', { class: 'month' }, Array.from({ length: cells }, (_, i) => dayCell(addDays(first, i - lead)))),
      key()),
    dayPanel());
}

function dayCell(date) {
  const pieces = piecesOn(date).filter((p) => !isTail(p, date));
  const shown = pieces.length > 3 ? pieces.slice(0, 2) : pieces;
  return h('button', {
    class: `day${date.slice(0, 7) === month ? '' : ' out'}${date < today() ? ' past' : ''}${date === today() ? ' today' : ''}`,
    'data-key': date, 'aria-pressed': String(date === selected),
    'aria-label': `${longDay(date)}: ${pieces.length ? pieces.map(spoken).join(', ') : t.free.toLowerCase()}`,
    onclick: () => { selected = date; render(); },
  },
  h('span', { class: 'num' }, String(Number(date.slice(8)))),
  shown.map(({ b }) => h('span', { class: `fill${b.status === 'hold' ? ' onhold' : ''}`, color: band(b.band).color },
    h('b', {}, shortHours(b)), h('span', { class: 'who' }, band(b.band).name))),
  pieces.length > shown.length ? h('span', { class: 'more' }, `+${pieces.length - shown.length}`) : null);
}

// ---------- version B: one week, days against hours ----------

function weekView() {
  const monday = addDays(selected, -((new Date(selected + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((date) => ({ date, pieces: piecesOn(date).filter((p) => !isTail(p, date)) }));
  const go = (date) => { selected = date; month = date.slice(0, 7); render(); };
  // 09:00 to midnight, opening earlier only when something is booked earlier.
  const starts = days.flatMap((d) => d.pieces.filter((p) => p.end - p.start < 1440).map((p) => Math.floor(p.start / 60)));
  const open = Math.min(9, ...starts);
  const sunday = days[6].date;
  const title = `${Number(monday.slice(8))}${monday.slice(0, 7) === sunday.slice(0, 7) ? '' : ` ${format(monday, { month: 'short' })}`} – ${format(sunday, { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return h('section', {},
    h('div', { class: 'bar' },
      h('h2', {}, title),
      h('button', { 'data-key': 'now', onclick: () => go(today()) }, t.today),
      h('button', { class: 'arrow', 'data-key': 'prev', 'aria-label': t.previousWeek, onclick: () => go(addDays(monday, -7)) }, '‹'),
      h('button', { class: 'arrow', 'data-key': 'next', 'aria-label': t.nextWeek, onclick: () => go(addDays(monday, 7)) }, '›')),
    h('div', { class: 'grid', style: { '--rows': 24 - open } },
      h('div', { class: 'axis', 'aria-hidden': 'true' }, Array.from({ length: 24 - open }, (_, i) => h('span', {}, String(open + i)))),
      days.map((d, i) => dayColumn(d, t.weekdays[i], open))),
    key());
}

function dayColumn({ date, pieces }, weekday, open) {
  const top = open * 60; const total = 1440 - top;
  // A click on empty time starts a booking there, up to three hours or until the next one begins.
  const book = (event) => {
    selected = date;
    if (!event.detail) { openBooking(null); return; }
    const box = event.currentTarget.getBoundingClientRect();
    let from = Math.floor((top + ((event.clientY - box.top) / box.height) * total) / 60) * 60;
    for (const p of pieces) if (p.start <= from && p.end > from) from = p.end;
    const to = Math.min(from + 180, 1440, ...pieces.filter((p) => p.start > from).map((p) => p.start));
    openBooking(null, { from: clock(from), to: clock(to % 1440) });
  };
  return h('div', { class: `col${date < today() ? ' past' : ''}${date === today() ? ' today' : ''}${pieces.length ? '' : ' empty-day'}` },
    h('div', { class: 'head' }, h('span', {}, weekday), h('b', {}, String(Number(date.slice(8)))), h('span', { class: 'is-free' }, pieces.length ? '' : t.free)),
    h('div', { class: 'hours' },
      h('button', { class: 'space', 'data-key': date, 'aria-label': `${longDay(date)}. ${t.newBooking}`, onclick: book }),
      pieces.map((p, i) => {
        const meets = (o) => o !== p && o.start < p.end && p.start < o.end;
        const half = pieces.some(meets); const right = half && pieces.slice(0, i).some(meets);
        const start = Math.max(p.start, top);
        return h('button', {
          class: `fill${p.b.status === 'hold' ? ' onhold' : ''}`, color: band(p.b.band).color, 'data-key': `${date}${p.b.id}`, 'aria-label': `${longDay(date)}: ${spoken(p)}`,
          style: { top: `${((start - top) / total) * 100}%`, height: `${((p.end - start) / total) * 100}%`, left: right ? '50%' : '0', right: half && !right ? '50%' : '0' },
          onclick: () => { selected = date; openBooking(p.b); },
        }, h('b', {}, shortHours(p.b)), h('span', { class: 'who' }, band(p.b.band).name), logo(band(p.b.band)));
      })));
}

function dayPanel() {
  const pieces = piecesOn(selected);
  const slots = [];
  let cursor = 0;
  const free = (from, to) => slots.push(h('li', { class: 'slot free' },
    h('time', {}, clock(from)),
    h('button', { 'data-key': `free${from}`, onclick: () => openBooking(null, suggest(from, to)) },
      from === 0 && to === 1440 ? t.freeAllDay : t.freeUntil(clock(to)))));
  for (const { b, start, end } of pieces) {
    if (start > cursor) free(cursor, start);
    slots.push(h('li', { class: `slot taken${b.status === 'hold' ? ' onhold' : ''}`, color: band(b.band).color },
      h('time', {}, clock(start)),
      h('button', { 'data-key': b.id, onclick: () => openBooking(b) },
        h('b', { class: 'wrapany' }, band(b.band).name),
        h('span', { class: 'wrapany' }, `${hours(b)}${b.series ? `, ${t.weeklyLog}` : ''}${b.status === 'hold' ? `, ${t.onHold.toLowerCase()}` : ''}`, b.note ? h('br') : null, b.note || null))));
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
      toggle(t.upcoming, !showPast, () => { showPast = false; render(); }),
      toggle(t.past, showPast, () => { showPast = true; render(); }),
      h('span', { style: { width: '12px' } }),
      toggle(t.everyBand, filter === 'all', () => { filter = 'all'; render(); }),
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
      h('span', { class: 'wrapany' }, `${band(b.band).name}${b.status === 'hold' ? ` (${t.onHold.toLowerCase()})` : ''}${b.cancelled ? ` (${t.cancelled})` : ''}`,
        b.note ? h('span', { class: 'tag' }, ` ${b.note}`) : null),
      b.cancelled ? h('span') : h('button', { 'data-key': b.id, onclick: () => openBooking(b) }, t.edit)));
  }
  if (!items.length) out.append(h('p', { class: 'empty' }, showPast ? t.noPast : t.noUpcoming));
  return out;
}

// One history line in the reader's language.
function describe(e) {
  if (e.detail) return translateOld(e.detail);
  if (e.act === 'renamed') return `${e.oldName} → ${e.name}`;
  if (e.act === 'added') return e.name;
  const parts = [when(e)];
  if (e.weekly) parts.push(t.weeklyLog);
  if (e.skipped?.length) parts.push(t.skippedLog(e.skipped.length));
  if (e.change?.band) parts.push(t.wasBand(e.change.band));
  if (e.change?.time) parts.push(t.before(when(e.change.time)));
  if (e.change?.status) parts.push(e.change.status === 'hold' ? t.nowHold : t.nowConfirmed);
  if (e.change?.note !== undefined) parts.push(e.change.note ? t.noteLog(e.change.note) : t.noteRemoved);
  return parts.join(', ') + (e.later ? ` ${t.laterLog}` : '');
}

// The first bookings were logged as finished English sentences.
function translateOld(detail) {
  if (language === 'en') return detail;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return detail
    .replace(/\w{3}, (\d{1,2}) (\w{3})\w? (\d{4})/g, (all, d, m, y) => (months.includes(m) ? yearDay(`${y}-${String(months.indexOf(m) + 1).padStart(2, '0')}-${d.padStart(2, '0')}`) : all))
    .replace(', every week', `, ${t.weeklyLog}`)
    .replace(' and every week after it', ` ${t.laterLog}`);
}

function historyView() {
  const now = madrid(new Date());
  const cancelled = state.bookings.filter((b) => b.cancelled && b.end > now).sort((x, y) => (x.start < y.start ? -1 : 1));
  const out = h('section', { class: 'log' }, h('h2', {}, t.historyTitle));
  if (!state.log.length) out.append(h('p', { class: 'empty' }, t.noHistory));
  out.append(h('ul', { class: 'rows' }, state.log.toReversed().slice(0, 300).map((e) => {
    const at = madrid(new Date(e.at));
    return h('li', { class: 'row-item' },
      h('span', { class: 'dot', color: band(e.band).color }),
      h('span', { class: 'tag' }, `${shortDay(at.slice(0, 10))}, ${at.slice(11)}`),
      h('span', { class: 'wrapany' }, h('b', {}, t.acts[e.act]?.(e.by, band(e.band).name) ?? e.by), describe(e)));
  })));
  if (cancelled.length) {
    out.append(h('h3', { class: 'month-name' }, t.cancelledAhead), h('ul', { class: 'rows' }, cancelled.map((b) => h('li', { class: 'row-item' },
      h('span', { class: 'dot', color: band(b.band).color }),
      h('span', {}, `${shortDay(b.start.slice(0, 10))}, ${hours(b)}`),
      h('span', {}, `${band(b.band).name} `, h('button', {
        'data-key': `r${b.id}`,
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try { await send({ type: 'restore', id: b.id, by: memory.get('name') || t.someone }); } catch (error) { button.disabled = false; button.after(h('p', { class: 'error', role: 'alert' }, error.message)); }
        },
      }, t.restore))))));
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
  $('bookingTitle').textContent = booking ? t.editBooking : t.newBooking;
  $('save').textContent = booking ? t.saveChanges : t.book;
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
  $('cancelButtons').replaceChildren(...(booking ? [drop(booking.series ? t.cancelWeek : t.cancelBooking, 'one')] : []), ...(booking?.series ? [drop(t.cancelLater, 'later')] : []));
  hints();
  $('bookingDialog').showModal();
}

function hints() {
  const f = form.elements;
  $('times').hidden = f.allDay.checked;
  $('nextDay').hidden = f.allDay.checked || !f.from.value || !f.to.value || f.to.value > f.from.value;
  $('weeklyHint').textContent = /^\d{4}-\d\d-\d\d$/.test(f.date.value)
    ? t.weeklyHint(format(f.date.value, { weekday: 'long' })) : '';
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
    if (skipped?.length) {
      notice(t.skipped(skipped.slice(0, 6).map(shortDay).join('; '), Math.max(0, skipped.length - 6)), true);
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
  $('bandTitle').textContent = target ? t.renameBand : t.addBand;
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

// ---------- language ----------

function applyLanguage() {
  t = texts[language];
  document.documentElement.lang = language;
  document.title = t.title;
  document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t[el.dataset.t]; });
  $('bands').setAttribute('aria-label', t.bands);
  $('language').textContent = t.otherLanguage;
  $('language').lang = language === 'es' ? 'en' : 'es';
  if (state) render();
}
$('language').addEventListener('click', () => {
  language = language === 'es' ? 'en' : 'es';
  memory.set('language', language);
  notice('');
  applyLanguage();
  if (!state) load();
});

// ---------- start ----------

applyLanguage();

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
$('tabs').addEventListener('click', (event) => { if (event.target.dataset.tab && state) { tab = event.target.dataset.tab; render(); } });
$('new').addEventListener('click', () => openBooking(null));
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { lastUse = Date.now(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastUse = Date.now(); load(); } });
// Check for the other band's changes, but not from a tab nobody has touched for ten minutes.
setInterval(() => { if (!document.hidden && Date.now() - lastUse < 600000) load(); }, 30000);
load();
