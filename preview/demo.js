// Made-up bookings for the two design versions. Nothing here touches the real calendar.
import { apply, addDays, emptyState } from './core.js';

const now = new Date().toISOString().slice(0, 10);
const first = `${now.slice(0, 7)}-01`;
const monday = addDays(first, -((new Date(first).getUTCDay() + 6) % 7));
let state = emptyState();
Object.assign(state.bands[0], { logo: 'sweet-venom.png' });
Object.assign(state.bands[1], { name: 'Disoriented', logo: 'disoriented.png' });
const add = (band, day, from, to, more = {}) => {
  state = apply(state, { type: 'add', by: 'Demo', band, date: addDays(monday, day), from, to, status: 'confirmed', ...more });
};
add('a', 1, '19:00', '22:00', { weekly: true });
add('b', 3, '20:00', '23:00', { weekly: true });
add('b', 12, '11:00', '14:00');
add('a', 12, '17:00', '21:00');
add('b', 20, '00:00', '00:00');
add('a', 9, '18:00', '20:00', { status: 'hold' });
add('a', 18, '19:30', '22:30');
add('b', 21, '18:00', '21:00');
add('b', 26, '16:00', '20:00', { status: 'hold' });
add('a', 27, '12:00', '15:00');

window.fetch = async (_, options) => {
  try {
    if (options?.method === 'POST') state = apply(state, JSON.parse(options.body));
    return Response.json(state);
  } catch (error) {
    return Response.json({ code: error.message, details: error.details, state }, { status: 409 });
  }
};

const root = document.documentElement;
const links = document.querySelectorAll('#versions a');
const show = () => {
  root.dataset.look = location.hash === '#week' ? 'week' : 'month';
  links.forEach((a) => (a.hash === `#${root.dataset.look}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  document.querySelector('[data-tab=calendar]').click();
};
addEventListener('hashchange', show);
show();
