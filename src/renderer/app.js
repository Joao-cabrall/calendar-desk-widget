// Widget page: draws the agenda / month and talks to main through window.api.
const $ = (id) => document.getElementById(id);
let view = {};            // settings from main (opacity, blur, material, …)
let tab = 'agenda';       // agenda | month
let filter = 'all';       // all | work | personal
let data = { events: [], errors: {} };
let month = null;         // { y, m } shown in the Month view
let picked = null;        // day clicked in the month grid (Date)

const AGENDA_DAYS = 14;
const SOURCES = { work: 'Work (Outlook)', personal: 'Personal (Google)', birthday: 'Birthdays', holiday: 'Holidays' };

// ---------- Dates (pt-PT style, 24 h) ----------

const pt = (d, o) => d.toLocaleDateString('pt-PT', o);
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
// Outlook gives local times without a zone; Google gives an offset. Both parse to local Dates.
const parse = (s) => new Date(s);

// Does event e take place on day d (local)? All-day ends are exclusive.
function onDay(e, d) {
  const s = parse(e.start), end = parse(e.end), d0 = startOfDay(d), d1 = addDays(d0, 1);
  return s < d1 && (end > d0 || (+end === +s && s >= d0));
}

function dayLabel(d) {
  const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 864e5);
  const date = pt(d, { day: 'numeric', month: 'long' });
  if (diff === 0) return `Today · ${date}`;
  if (diff === 1) return `Tomorrow · ${date}`;
  return pt(d, { weekday: 'long', day: 'numeric', month: 'long' });
}

// ---------- Filtering ----------

// The pills are hidden when only work or only personal calendars are on;
// then everything shows.
const pills = () => !$('ctx').hidden;
const shownFilter = () => (pills() ? filter : 'all');

// Birthdays show with All and Personal; holidays with every filter.
function visible(e) {
  const f = shownFilter();
  return f === 'all' || e.source === 'holiday' || (f === 'work' ? e.source === 'work' : e.source !== 'work');
}

// Events of one day: holidays, birthdays and other all-day events first, then by time.
const RANK = { holiday: 2, birthday: 1 };
function eventsOn(d) {
  return data.events.filter((e) => visible(e) && onDay(e, d)).sort((a, b) =>
    (RANK[b.source] || 0) - (RANK[a.source] || 0) || b.allDay - a.allDay ||
    parse(a.start) - parse(b.start) || a.title.localeCompare(b.title));
}

// ---------- Rendering ----------

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const label = (e) => (e.source === 'birthday' ? `🎂 ${e.title}${e.age != null ? ` (${e.age})` : ''}` : e.title);

// Work and personal events open the Edit event window (with an Open in Outlook /
// Google button there); birthdays open the contact in the browser.
const open = async (e) => {
  if (e.source === 'work' || e.source === 'personal') return window.api.openEditEvent(e.key);
  const res = await window.api.openEvent(e.key);
  if (!res.ok && res.message) toast(res.message);
};

// One event: a pastel card in its calendar's colour (like Apple Calendar).
function eventRow(e, d) {
  const li = el('li', `row ev ${e.source}`);
  const mid = el('div', 'mid');
  const name = el(e.source === 'holiday' ? 'span' : 'button', 'name'); // holidays open nothing
  name.append(label(e));
  name.title = [e.title, e.location].filter(Boolean).join('\n');
  if (e.source !== 'holiday') name.onclick = () => open(e);
  mid.append(name);
  if (e.location) mid.append(el('div', 'kind', e.location));
  li.append(mid);

  const right = el('div', 'right');
  if (e.allDay) right.append(el('div', 'when', ['birthday', 'holiday'].includes(e.source) ? '' : 'All day'));
  else {
    const s = parse(e.start), end = parse(e.end);
    // An event that started on an earlier day shows "→ end".
    right.append(el('div', 'when', sameDay(s, d) ? hhmm(s) : '…'));
    right.append(el('div', 'when end', sameDay(end, d) || +end === +addDays(startOfDay(d), 1) ? hhmm(end) : '…'));
  }
  li.append(right);
  return li;
}

function dayGroup(d, events) {
  const items = [el('li', `day${sameDay(d, new Date()) ? ' today' : ''}`, dayLabel(d))];
  return items.concat(events.map((e) => eventRow(e, d)));
}

function renderAgenda() {
  const today = startOfDay(new Date());
  let rows = [];
  for (let i = 0; i < AGENDA_DAYS; i++) {
    const d = addDays(today, i), evs = eventsOn(d);
    if (evs.length) rows = rows.concat(dayGroup(d, evs));
  }
  $('list').replaceChildren(...rows);
  $('empty').textContent = 'Nothing in the next 14 days';
  $('empty').hidden = rows.length > 0 || !data.updated;
}

function renderMonth() {
  const today = startOfDay(new Date());
  const first = new Date(month.y, month.m, 1);
  const start = addDays(first, -((first.getDay() + 6) % 7)); // Monday
  const mt = pt(first, { month: 'long', year: 'numeric' }); // "dezembro de 2026"
  $('mtitle').textContent = mt[0].toUpperCase() + mt.slice(1);
  const cells = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((w) => el('span', 'wd', w)); // seg … dom
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const evs = eventsOn(d);
    const c = el('button', 'cell');
    if (d.getMonth() !== month.m) c.classList.add('out');
    if (sameDay(d, today)) c.classList.add('today');
    if (picked && sameDay(d, picked)) c.classList.add('picked');
    c.append(el('span', 'num', d.getDate()), el('span', 'evs'));
    c.evs = evs; // filled by fillCells once the cell size is known
    c.onclick = () => { picked = d; render(); };
    cells.push(c);
  }
  $('grid').replaceChildren(...cells);
  fillCells();
  // Events of the clicked day (today if none clicked and it's this month).
  const d = picked || (today.getMonth() === month.m && today.getFullYear() === month.y ? today : null);
  const evs = d ? eventsOn(d) : [];
  $('list').replaceChildren(...(d ? dayGroup(d, evs) : []));
  $('empty').textContent = 'No events';
  $('empty').hidden = !d || evs.length > 0 || !data.updated;
}

// Event chips with the event names inside the month cells, as many as fit
// (always at least one: rows never get shorter than a day number plus a chip),
// and "+n" by the day number for the ones that don't fit. Runs again whenever
// the widget is resized.
const CHIP = 14; // chip line height, px
function fillCells() {
  const cells = [...document.querySelectorAll('.cell')];
  if (!cells.length || $('month').hidden) return;
  const c0 = cells[0];
  const room = c0.clientHeight - c0.querySelector('.num').offsetHeight - 2;
  const fit = Math.max(1, Math.floor((room + 1) / CHIP));
  for (const c of cells) {
    const evs = c.evs, box = c.querySelector('.evs');
    box.replaceChildren(...evs.slice(0, fit).map((e) => {
      const chip = el('span', `chip ev ${e.source}`, label(e));
      chip.title = label(e);
      return chip;
    }));
    c.querySelector('.more')?.remove();
    if (evs.length > fit) c.append(el('span', 'more', `+${evs.length - fit}`));
  }
}
new ResizeObserver(() => requestAnimationFrame(fillCells)).observe($('grid'));

function renderErrors() {
  const banners = [];
  const f = shownFilter();
  for (const [src, err] of Object.entries(data.errors || {})) {
    // Personal and birthdays fail together when Google isn't connected: one banner.
    if (src === 'birthday' && data.errors.personal?.code === err.code && ['setup', 'reauth'].includes(err.code)) continue;
    if (f === 'work' && src !== 'work') continue;
    if (f === 'personal' && src === 'work') continue;
    const b = el('div', 'error');
    const label = ['setup', 'reauth'].includes(err.code) && src !== 'work' ? 'Google' : SOURCES[src];
    b.append(el('span', null, `${label}: ${err.message}`));
    const btn = el('button', null, ['setup', 'reauth'].includes(err.code) ? 'Connect' : 'Retry');
    btn.onclick = () => (btn.textContent === 'Connect' ? window.api.openSetup() : window.api.refresh(src === 'work' ? ['work'] : [src]));
    b.append(btn);
    banners.push(b);
  }
  $('errors').replaceChildren(...banners);
}

function render() {
  if (!month) return; // settings not loaded yet
  $('title').textContent = tab === 'agenda' ? 'Agenda' : 'Month';
  $('today').textContent = pt(new Date(), { weekday: 'long', day: 'numeric', month: 'long' });
  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.view === tab));
  document.querySelectorAll('.ctx button').forEach((b) => b.classList.toggle('on', b.dataset.f === shownFilter()));
  $('month').hidden = tab !== 'month';
  $('list').classList.toggle('under', tab === 'month');
  $('empty').classList.toggle('under', tab === 'month'); // a short line, so the grid keeps its room
  renderErrors();
  if (tab === 'agenda') renderAgenda(); else renderMonth();
}

function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

function applySettings(s) {
  view = s;
  applyOpacity(s.opacity);
  const root = document.documentElement.style;
  root.setProperty('--accent', s.accent);
  // Calendar colours (Calendars and colours window): --work, --personal, …
  for (const [id, c] of Object.entries(s.calendars)) root.setProperty(`--${id}`, c.color);
  // Pills only when both work and personal calendars are on.
  const work = s.calendars.work.on, personal = s.calendars.personal.on || s.calendars.birthday.on;
  $('ctx').hidden = !(work && personal);
  $('desk').title = `Send to desktop (${s.hotkey.replace('Super', 'Win')} brings it back)`;
  render();
}

// Card tint + text outline for an opacity (0-100). Without blur and with a
// light tint, letters get an outline so they stay readable.
// See-through (no blur, under 50 %): the text colour follows what's behind
// the widget (dark text on a light backdrop, white text on a dark one), as
// main measures it. Otherwise it follows the Windows light/dark setting.
let backdrop = null; // 'light' | 'dark' | null (not measured)
function applyOpacity(opacity) {
  const outline = view.material === 'clear' && opacity < 50;
  document.body.className = `${view.material}${outline ? ' outline' : ''}${outline && backdrop ? ` on-${backdrop}` : ''}`;
  document.documentElement.style.setProperty('--alpha', opacity / 100);
}
window.api.onBackdrop((b) => { backdrop = b; applyOpacity(view.opacity); });

// ---------- Custom transparency panel ----------

function openLook() {
  $('look-opacity').value = view.opacity;
  $('look-val').textContent = `${view.opacity}%`;
  $('look-blur').checked = view.blur;
  $('look-blur-row').hidden = !view.canBlur; // no blur on Windows 10
  $('look').hidden = false;
}

const lookValue = () => ({ opacity: Number($('look-opacity').value), blur: $('look-blur').checked });

$('look-opacity').oninput = () => { // live preview while dragging
  $('look-val').textContent = `${$('look-opacity').value}%`;
  applyOpacity(Number($('look-opacity').value));
};
$('look-opacity').onchange = () => window.api.setLook(lookValue());
$('look-blur').onchange = () => window.api.setLook({ ...lookValue(), reopen: true }); // window is recreated
$('look-done').onclick = () => { $('look').hidden = true; };
window.api.onOpenLook(openLook);

// ---------- Keyboard shortcut panel ----------

const DEFAULT_HOTKEY = 'Ctrl+Alt+C';
const NAMED = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete' };
let newHotkey = null;

// A key press -> Electron shortcut text like "Alt+C" (by key position, so
// it's the same whatever keyboard layout is active).
function hotkeyOf(e) {
  const c = e.code;
  const key = /^Key[A-Z]$/.test(c) ? c.slice(3)
    : /^Digit\d$/.test(c) ? c.slice(5)
    : /^Numpad\d$/.test(c) ? 'num' + c.slice(6)
    : /^F\d{1,2}$/.test(c) ? c
    : NAMED[c];
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  return { mods, key, text: [...mods, key].filter(Boolean).join('+').replace('Super', 'Win') };
}

function showHotkey(accel, msg = '', bad = false) {
  newHotkey = accel;
  $('keys-box').textContent = accel ? accel.replace('Super', 'Win') : 'Press keys…';
  $('keys-msg').textContent = msg;
  $('keys-msg').classList.toggle('bad', bad);
  $('keys-save').disabled = !accel || accel === view.hotkey;
}

function openHotkey() {
  window.api.editHotkey(true); // so pressing the current one here doesn't move the widget
  showHotkey(view.hotkey, 'Press the new keys, e.g. Alt+C.');
  $('keys').hidden = false;
}
function closeHotkey() {
  $('keys').hidden = true;
  window.api.editHotkey(false);
}

document.addEventListener('keydown', (e) => {
  if ($('keys').hidden) return;
  e.preventDefault();
  if (e.key === 'Escape') return closeHotkey();
  const k = hotkeyOf(e);
  if (!k.key) return showHotkey(null, k.mods.length ? `${k.text}+…` : 'Press the new keys, e.g. Alt+C.');
  if (!k.mods.some((m) => m !== 'Shift') && !/^F\d/.test(k.key)) return showHotkey(null, `Add Ctrl or Alt to ${k.text}.`, true);
  showHotkey(k.text.replace('Win', 'Super'));
}, true);

$('keys-save').onclick = async () => {
  const res = await window.api.setHotkey(newHotkey);
  if (res.ok) closeHotkey(); // main sends the new settings
  else showHotkey(null, res.message, true);
};
$('keys-default').onclick = () => showHotkey(DEFAULT_HOTKEY);
$('keys-cancel').onclick = closeHotkey;
window.addEventListener('blur', () => { if (!$('keys').hidden) closeHotkey(); }); // clicked away: keep the old one
window.api.onOpenHotkey(openHotkey);

// ---------- Wiring ----------

function goMonth(delta) {
  const d = delta === 0 ? new Date() : new Date(month.y, month.m + delta, 1);
  month = { y: d.getFullYear(), m: d.getMonth() };
  picked = delta === 0 ? startOfDay(new Date()) : null;
  window.api.setMonth(month.y, month.m); // main fetches that month
  render();
}

document.querySelectorAll('.seg button').forEach((b) => {
  b.onclick = () => { tab = b.dataset.view; window.api.setView(tab); render(); };
});
document.querySelectorAll('.ctx button').forEach((b) => {
  b.onclick = () => { filter = b.dataset.f; window.api.setFilter(filter); render(); };
});
$('prev').onclick = () => goMonth(-1);
$('next').onclick = () => goMonth(1);
$('mtitle').onclick = () => goMonth(0);
$('refresh').onclick = () => window.api.refresh();
// "+": new event, on the day picked in the month grid (else today).
$('add').onclick = () => {
  const d = tab === 'month' && picked ? picked : new Date();
  window.api.openNewEvent(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
};
$('more').onclick = () => window.api.menu();
$('desk').onclick = () => window.api.toDesktop();

window.api.onData((d) => {
  data = d;
  if (!month) month = d.month;
  const t = new Date(d.updated);
  $('updated').textContent = `Updated ${hhmm(t)}`;
  render();
});
window.api.onLoading((on) => $('refresh').classList.toggle('spin', on));
window.api.onSettings(applySettings);

window.api.settings().then((s) => {
  tab = s.view;
  filter = s.filter || 'all';
  const n = new Date();
  month = month || { y: n.getFullYear(), m: n.getMonth() };
  applySettings(s); // (draws the page)
});

// Redraw after midnight (Today / Tomorrow move on).
setInterval(render, 60 * 1000);
