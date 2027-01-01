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
const format = (date, options) => new Intl.DateTimeFormat(t.locale, { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const longDay = (date) => capital(format(date, { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDay = (date) => format(date, { weekday: 'short', day: 'numeric', month: 'short' });
const yearDay = (date) => format(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const monthName = (date) => capital(format(date, { month: 'long', year: 'numeric' }));
const band = (id) => state.bands.find((b) => b.id === id) ?? { name: t.unknownBand, color: '#a49d90' };
// Logos go by band id, so they stay put if a band changes its name. A band without one shows its colour.
const logos = { a: 'sweet-venom.png', b: 'disoriented.png' };
const badge = (b) => (logos[b.id] ? h('img', { class: 'logo', src: logos[b.id], alt: '' }) : h('span', { class: 'dot' }));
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
    ...state.bands.map((b) => h('button', { color: b.color, title: t.renameBand, onclick: () => openBand(b) }, badge(b), b.name)),
  );
  document.querySelectorAll('#tabs button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const focused = document.activeElement?.dataset?.key;
  main.replaceChildren({ calendar: calendarView, list: listView, history: historyView }[tab]());
  if (focused) main.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

// "19–22" rather than "19:00–22:00": short enough to sit inside a phone-sized day. Midnight ends as 24.
const shortClock = (time) => time.replace(':00', '').replace(/^0(?=\d)/, '');
const shortHours = (b) => (isAllDay(b) ? t.allDay : `${shortClock(b.start.slice(11))}–${shortClock(b.end.slice(11).replace('00:00', '24:00'))}`);
const spoken = ({ b }) => `${band(b.band).name} ${hours(b)}${b.status === 'hold' ? ` ${t.onHold.toLowerCase()}` : ''}`;
// The end of a late night belongs to the evening before, so it does not mark the next day as booked.
const isTail = (p, date) => p.b.start.slice(0, 10) < date && p.end <= 360;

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
        h('button', { 'data-key': 'now', onclick: () => go(today().slice(0, 7)) }, t.today),
        h('button', { class: 'arrow', 'data-key': 'prev', 'aria-label': t.previousMonth, onclick: () => go(addDays(first, -1).slice(0, 7)) }, '‹'),
        h('button', { class: 'arrow', 'data-key': 'next', 'aria-label': t.nextMonth, onclick: () => go(nextMonth) }, '›')),
      h('div', { class: 'week', 'aria-hidden': 'true' }, t.weekdays.map((d) => h('span', {}, d))),
      h('div', { class: 'month' }, Array.from({ length: cells }, (_, i) => dayCell(addDays(first, i - lead)))),
      h('p', { class: 'key' },
        h('span', {}, h('i'), t.confirmed),
        h('span', {}, h('i', { class: 'hold' }), t.onHold),
        h('span', {}, h('i', { class: 'none' }), t.free))),
    dayPanel());
}

function dayCell(date) {
  const pieces = piecesOn(date).filter((p) => !isTail(p, date));
  const shown = pieces.length > 3 ? pieces.slice(0, 2) : pieces;
  // The cell runs from 09:00 at the top to midnight at the bottom, so free hours stay visibly empty.
  const gap = (minutes) => h('span', { style: { flexGrow: Math.max(0, minutes) } });
  let at = 540;
  const parts = shown.flatMap(({ b, start, end }) => {
    const from = Math.max(at, start); const before = gap(from - at);
    at = Math.max(at, end);
    return [before, h('span', { class: `fill${b.status === 'hold' ? ' onhold' : ''}`, color: band(b.band).color, style: { flexGrow: Math.max(0, end - Math.max(540, start)) } },
      h('b', { class: shortHours(b).includes(':') && 'long' }, shortHours(b)), h('span', { class: 'who' }, band(b.band).name))];
  });
  parts.push(gap(1440 - at));
  return h('button', {
    class: `day${date.slice(0, 7) === month ? '' : ' out'}${date < today() ? ' past' : ''}${date === today() ? ' today' : ''}`,
    'data-key': date, 'aria-pressed': String(date === selected),
    'aria-label': `${longDay(date)}: ${pieces.length ? pieces.map(spoken).join(', ') : t.free.toLowerCase()}`,
    onclick: () => { selected = date; render(); },
  },
  h('span', { class: 'num' }, String(Number(date.slice(8)))),
  h('span', { class: 'hours' }, parts),
  pieces.length > shown.length ? h('span', { class: 'more' }, `+${pieces.length - shown.length}`) : null);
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
  if (e.kept?.length) parts.push(t.keptLog(e.kept.length));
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
    return h('label', { color: b.color }, input, h('span', {}, badge(b), b.name));
  }));
  $('bookingTitle').textContent = booking ? t.editBooking : t.newBooking;
  // A weekly booking can be changed for one week or for all the weeks still to come.
  const repeats = Boolean(booking?.series) && booking.start.slice(0, 10) >= today();
  $('save').textContent = repeats ? t.saveWeek : booking ? t.saveChanges : t.book;
  $('saveAll').hidden = !repeats; $('saveAllHint').hidden = !repeats;
  form.querySelector('.actions').classList.toggle('pairs', repeats);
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
    const left = action.scope === 'all' ? state.log.at(-1)?.kept : action.weekly ? state.log.at(-1)?.skipped : null;
    if (left?.length) {
      const say = action.scope === 'all' ? t.kept : t.skipped;
      notice(say(left.slice(0, 6).map(shortDay).join('; '), Math.max(0, left.length - 6)), true);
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
    scope: event.submitter?.id === 'saveAll' ? 'all' : undefined,
  });
});

// ---------- band dialog ----------

function openBand(target) {
  editingBand = target;
  const f = $('bandForm');
  f.reset(); showError(f, '');
  $('bandTitle').textContent = t.renameBand;
  f.elements.name.value = target.name;
  f.elements.by.value = memory.get('name') ?? '';
  $('bandDialog').showModal();
  f.elements.name.select();
}
$('bandForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const f = event.currentTarget;
  submit({ type: 'band', id: editingBand.id, name: f.elements.name.value, by: f.elements.by.value }, f, $('bandDialog'));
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
