import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, emptyState } from '../lib/core.js';
import { makeHandler } from '../lib/handler.js';
import { texts } from '../public/text.js';

const booking = { type: 'add', band: 'a', status: 'confirmed', by: 'Ana', date: '2027-01-05', from: '19:00', to: '22:00' };
const start = () => apply(emptyState(), booking);
const refuses = (state, change, reason) => assert.throws(() => apply(state, { ...booking, ...change }), { message: reason });

test('a confirmed booking locks its time', () => {
  refuses(start(), { band: 'b', from: '21:00', to: '23:00' }, 'taken');
  refuses(start(), { band: 'b', status: 'hold', from: '18:00', to: '19:15' }, 'taken');
  assert.equal(apply(start(), { ...booking, band: 'b', from: '22:00', to: '23:00' }).bookings.length, 2);
});

test('holds can overlap each other', () => {
  const held = apply(emptyState(), { ...booking, status: 'hold' });
  assert.equal(apply(held, { ...booking, band: 'b', status: 'hold' }).bookings.length, 2);
});

test('a late booking runs into the next day', () => {
  const state = apply(emptyState(), { ...booking, from: '22:00', to: '01:00' });
  assert.equal(state.bookings[0].end, '2027-01-06T01:00');
  refuses(state, { date: '2027-01-06', from: '00:30', to: '02:00' }, 'taken');
});

test('bad input is refused', () => {
  refuses(emptyState(), { by: ' ' }, 'noName');
  refuses(emptyState(), { date: '2027-02-30' }, 'badDate');
  refuses(emptyState(), { to: '25:00' }, 'noTime');
});

test('a weekly booking fills the year, skips taken weeks and keeps going', () => {
  const at = '2027-01-01T10:00:00.000Z';
  let state = apply(emptyState(), { ...booking, date: '2027-01-19' }, at);
  state = apply(state, { ...booking, band: 'b', weekly: true }, at);
  const weekly = (s) => s.bookings.filter((b) => b.band === 'b' && !b.cancelled);
  assert.equal(weekly(state).length, 51);
  assert.deepEqual(state.log.at(-1).skipped, ['2027-01-19']);
  assert.throws(() => apply(state, { ...booking, weekly: true }, at), { message: 'taken' });

  const later = apply(state, { ...booking, date: '2027-03-06' }, '2027-03-05T10:00:00.000Z');
  assert.equal(weekly(later).at(-1).start.slice(0, 10), '2028-02-29');

  const third = weekly(state)[2];
  const oneOff = apply(state, { type: 'cancel', id: third.id, scope: 'one', by: 'Leo' }, at);
  assert.equal(weekly(oneOff).length, 50);
  const stopped = apply(state, { type: 'cancel', id: third.id, scope: 'later', by: 'Leo' }, at);
  assert.equal(weekly(stopped).length, 2);
  assert.equal(weekly(apply(stopped, { ...booking, date: '2027-06-05' }, '2027-06-01T10:00:00.000Z')).length, 2);

  const back = apply(stopped, { type: 'restore', id: third.id, by: 'Leo' }, at);
  assert.equal(weekly(back).length, 3);
  const taken = apply(stopped, { ...booking, date: third.start.slice(0, 10) }, at);
  assert.throws(() => apply(taken, { type: 'restore', id: third.id, by: 'Leo' }), { message: 'taken', details: { band: 'Sweet Venom', start: '2027-01-26T19:00', end: '2027-01-26T22:00' } });
});

test('an existing booking can become weekly', () => {
  const at = '2027-01-01T10:00:00.000Z';
  const state = apply(emptyState(), booking, at);
  const next = apply(state, { ...booking, type: 'edit', id: state.bookings[0].id, weekly: true }, at);
  assert.equal(next.bookings.length, 52);
});

test('a weekly booking can be changed for every week to come', () => {
  const at = '2027-01-20T10:00:00.000Z';
  const weekly = (s) => s.bookings.filter((b) => b.series && !b.cancelled);
  let state = apply(emptyState(), { ...booking, weekly: true }, '2027-01-01T10:00:00.000Z'); // Tuesdays 19-22 from 5 January
  state = apply(state, { ...booking, band: 'b', date: '2027-02-10', from: '18:00', to: '20:00' }, at);
  const [, , , fourth, fifth] = weekly(state);
  state = apply(state, { type: 'cancel', id: fifth.id, scope: 'one', by: 'Leo' }, at);
  const edit = { ...booking, type: 'edit', id: fourth.id, scope: 'all', date: '2027-01-27', from: '17:00', to: '21:00', note: 'x' };

  const next = apply(state, edit, at);
  const starts = weekly(next).map((b) => b.start);
  assert.deepEqual(starts.slice(0, 6), ['2027-01-05T19:00', '2027-01-12T19:00', '2027-01-19T19:00', '2027-01-27T17:00', '2027-02-09T19:00', '2027-02-17T17:00']);
  assert.deepEqual(next.log.at(-1).kept, ['2027-02-09']);
  assert.equal(next.bookings.find((b) => b.id === fifth.id).start, '2027-02-02T19:00');
  assert.equal(new Set(starts).size, starts.length);
  assert.equal(apply(next, edit, at), next);

  // Weeks added later follow the new plan.
  const later = apply(next, { ...booking, date: '2027-06-05' }, '2027-06-01T10:00:00.000Z');
  assert.equal(weekly(later).at(-1).start, '2028-05-24T17:00');

  // The week being edited has to fit, and a change to one week leaves the rest alone.
  assert.throws(() => apply(state, { ...edit, date: '2027-02-10' }, at), { message: 'taken' });
  const one = apply(state, { ...edit, scope: undefined }, at);
  assert.equal(weekly(one).filter((b) => b.start.endsWith('17:00')).length, 1);
});

test('when several people book the same time at once, one gets it', async () => {
  let saved = null; let version = 0;
  const pause = () => new Promise((r) => setTimeout(r, 5));
  const { POST } = makeHandler({
    async read() { await pause(); return saved; },
    async write(state, tag) { await pause(); if (saved?.tag !== tag) return false; saved = { state, tag: version += 1 }; return true; },
  });
  const replies = await Promise.all(['a', 'b', 'a', 'b'].map((band) => POST(new Request('http://x/', { method: 'POST', body: JSON.stringify({ ...booking, band }) }))));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409]);
  assert.equal(saved.state.bookings.length, 1);
});

test('storage trouble is reported', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { GET } = makeHandler({ async read() { throw new TypeError('down'); } });
  const reply = await GET();
  assert.equal(reply.status, 500);
  assert.equal((await reply.json()).code, 'storage');
});

test('Spanish and English have the same texts, and every server error has words', async () => {
  const shape = (value) => (value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, shape(value[k])])) : Array.isArray(value) ? value.length : typeof value);
  assert.deepEqual(shape(texts.es), shape(texts.en));
  const { readFile } = await import('node:fs/promises');
  const server = await readFile(new URL('../lib/core.js', import.meta.url), 'utf8') + await readFile(new URL('../lib/handler.js', import.meta.url), 'utf8');
  const codes = [...server.matchAll(/(?:fail\(|code: )'(\w+)'/g)].map((m) => m[1]);
  assert.ok(codes.length > 10);
  for (const code of codes) assert.ok(texts.es.errors[code], code);
  const page = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const [, key] of page.matchAll(/data-t="(\w+)"/g)) assert.equal(typeof texts.es[key], 'string', key);
});
