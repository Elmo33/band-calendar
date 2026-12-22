import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, emptyState } from '../lib/core.js';
import { makeHandler } from '../lib/handler.js';

const booking = { type: 'add', band: 'a', kind: 'Rehearsal', status: 'confirmed', by: 'Ana', date: '2027-01-05', from: '19:00', to: '22:00' };
const start = () => apply(emptyState(), booking);
const refuses = (state, change, reason) => assert.throws(() => apply(state, { ...booking, ...change }), reason);

test('a confirmed booking locks its time', () => {
  refuses(start(), { band: 'b', from: '21:00', to: '23:00' }, /Sweet Venom already has/);
  refuses(start(), { band: 'b', status: 'hold', from: '18:00', to: '19:15' }, /already has/);
  assert.equal(apply(start(), { ...booking, band: 'b', from: '22:00', to: '23:00' }).bookings.length, 2);
});

test('holds can overlap each other', () => {
  const held = apply(emptyState(), { ...booking, status: 'hold' });
  assert.equal(apply(held, { ...booking, band: 'b', status: 'hold' }).bookings.length, 2);
});

test('a late booking runs into the next day', () => {
  const state = apply(emptyState(), { ...booking, from: '22:00', to: '01:00' });
  assert.equal(state.bookings[0].end, '2027-01-06T01:00');
  refuses(state, { date: '2027-01-06', from: '00:30', to: '02:00' }, /already has/);
});

test('bad input is refused', () => {
  refuses(emptyState(), { by: ' ' }, /name/);
  refuses(emptyState(), { date: '2027-02-30' }, /exist/);
  refuses(emptyState(), { to: '25:00' }, /time/);
});

test('weekly bookings: all dates or none, cancel later weeks, restore', () => {
  refuses(start(), { date: '2026-12-29', repeatUntil: '2027-01-31' }, /5 Jan/);
  let state = apply(emptyState(), { ...booking, repeatUntil: '2027-02-02' });
  assert.equal(state.bookings.length, 5);
  const third = state.bookings[2];
  state = apply(state, { type: 'cancel', id: third.id, scope: 'later', by: 'Ana' });
  assert.equal(state.bookings.filter((b) => b.cancelled).length, 3);
  const taken = apply(state, { ...booking, band: 'b', date: '2027-01-19' });
  assert.throws(() => apply(taken, { type: 'restore', id: third.id, by: 'Ana' }), /Noname/);
  assert.equal(apply(state, { type: 'restore', id: third.id, by: 'Ana' }).log.at(-1).act, 'restored');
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

test('storage trouble gives a readable error', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { GET } = makeHandler({ async read() { throw new TypeError('down'); } });
  const reply = await GET();
  assert.equal(reply.status, 500);
  assert.match((await reply.json()).error, /storage/);
});
