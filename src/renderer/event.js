// New event window (the widget's "+"), laid out like Apple Calendar's sheet:
// title, start/end, all-day, repeat, location, invitees, calendar, show as,
// alerts, notes and URL. Main saves it to Outlook (work) or Google (personal).
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const at = (date, time) => new Date(`${date}T${time || '00:00'}`);

let calendar = null;
let length = 3600e3; // end - start, kept when the start moves (like Apple Calendar)
let busyTouched = false; // Show as follows all-day (Free) until you change it

// ---------- Start / end ----------

function setEnd(d) { $('ed').value = dateOf(d); $('et').value = timeOf(d); }

// Default times: the next full hour today, 09:00 on another day; one hour long.
function setDay(date) {
  const now = new Date();
  let s;
  if (!date || date === dateOf(now)) { s = new Date(now); s.setHours(now.getHours() + 1, 0, 0, 0); }
  else { const [y, m, d] = date.split('-').map(Number); s = new Date(y, m - 1, d, 9); }
  $('sd').value = dateOf(s); $('st').value = timeOf(s);
  length = 3600e3;
  setEnd(new Date(+s + length));
}

$('sd').onchange = $('st').onchange = () => {
  const s = at($('sd').value, $('st').value);
  if (!isNaN(s)) setEnd(new Date(+s + length));
};
$('ed').onchange = $('et').onchange = () => {
  const len = at($('ed').value, $('et').value) - at($('sd').value, $('st').value);
  if (!isNaN(len) && len >= 0) length = len;
};

// ---------- Alerts ----------

// Minutes before the start. All-day events start at 00:00, so "1 day before
// (09:00)" is 15 hours before (as Google Calendar does it).
const TIMED = [[0, 'At time of event'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'],
  [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before'], [2880, '2 days before'], [10080, '1 week before']];
const ALL_DAY = [[900, '1 day before (09:00)'], [2340, '2 days before (09:00)'], [9540, '1 week before (09:00)']];

function fillAlerts() {
  const list = $('allday').checked ? ALL_DAY : TIMED;
  const opts = (first) => [...first, ...list].map(([v, t]) => new Option(t, v));
  const keep1 = $('alert1').value, keep2 = $('alert2').value;
  $('alert1').replaceChildren(...opts([['default', 'Calendar default'], ['none', 'None']]));
  $('alert2').replaceChildren(...opts([['none', 'None']]));
  if ([...$('alert1').options].some((o) => o.value === keep1)) $('alert1').value = keep1;
  if ([...$('alert2').options].some((o) => o.value === keep2)) $('alert2').value = keep2;
  showAlert2();
}
// A second alert: Google only (an Outlook appointment has one reminder), and
// once the first one is a set time.
function showAlert2() {
  $('alert2-row').hidden = calendar !== 'personal' || ['default', 'none'].includes($('alert1').value);
}
$('alert1').onchange = showAlert2;

// ---------- All-day, repeat, show as, invitees ----------

$('allday').onchange = () => {
  const on = $('allday').checked;
  for (const id of ['st', 'et']) { $(id).hidden = on; $(id).required = !on; }
  if (!busyTouched) $('busy').value = on ? 'free' : 'busy';
  fillAlerts();
};
$('busy').onchange = () => { busyTouched = true; };
$('repeat').onchange = () => { $('until-row').hidden = !$('repeat').value; };
$('invitees').oninput = () => { $('invite-note').hidden = !$('invitees').value.trim(); };

// ---------- Calendar ----------

function pick(id) {
  calendar = id;
  document.querySelectorAll('#cals button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
  showAlert2();
}

window.api.newEventInfo().then(({ calendars, last, date }) => {
  setDay(date);
  fillAlerts();
  $('cals').replaceChildren(...calendars.map((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = c.id;
    const dot = document.createElement('i');
    dot.className = 'dot';
    dot.style.background = c.color;
    b.append(dot, c.name);
    b.onclick = () => pick(c.id);
    return b;
  }));
  if (!calendars.length) {
    $('msg').textContent = 'Switch on Work or Personal in Calendars and colours.';
    $('add').disabled = true;
  } else pick(calendars.some((c) => c.id === last) ? last : calendars[0].id);
});
window.api.onNewEventDate(setDay); // "+" pressed again on another day

// ---------- Add ----------

$('f').onsubmit = async (e) => {
  e.preventDefault();
  $('add').disabled = true;
  $('msg').textContent = '';
  $('connect').hidden = true;
  const res = await window.api.addEvent({
    calendar, title: $('title').value, location: $('location').value, allDay: $('allday').checked,
    startDate: $('sd').value, startTime: $('st').value, endDate: $('ed').value, endTime: $('et').value,
    repeat: $('repeat').value, until: $('until').value,
    invitees: $('invitees').value, busy: $('busy').value,
    alerts: [$('alert1').value, $('alert2-row').hidden ? 'none' : $('alert2').value],
    notes: $('notes').value, url: $('url').value,
  });
  $('add').disabled = false;
  if (res.ok) return; // main closes the window
  $('msg').textContent = res.message || 'Could not add the event.';
  $('connect').hidden = !['scope', 'setup', 'reauth'].includes(res.code);
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
$('connect').onclick = () => window.api.openSetup();
$('cancel').onclick = () => window.close();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.close(); });
