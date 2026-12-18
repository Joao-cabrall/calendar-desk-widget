// Calendars and colours window: a tick box and a colour for each calendar.
// Every change goes straight to main, which updates the widget.
const $ = (id) => document.getElementById(id);

const NAMES = {
  work: ['Work', 'Outlook'],
  personal: ['Personal', 'Google Calendar'],
  birthday: ['Birthdays', 'Google contacts'],
  holiday: ['Holidays', 'Portugal'],
};
// Pastel colours in the spirit of Apple Calendar's palette.
const PALETTE = ['#f2665e', '#f4a259', '#e8c547', '#4cc77a', '#45b8c4', '#5b9cf5', '#a77be0', '#ec6fa8', '#a2845e'];

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function row(id, cal) {
  const box = el('div', `cal${cal.on ? '' : ' off'}`);

  const line = el('label', 'line');
  const tick = el('input');
  tick.type = 'checkbox';
  tick.checked = cal.on;
  const dot = el('i', 'dot');
  line.append(tick, dot, el('span', 'name', NAMES[id][0]), el('span', 'sub', NAMES[id][1]));

  const swatches = el('div', 'swatches');
  const custom = el('label');
  custom.title = 'Other colour…';
  const picker = el('input');
  picker.type = 'color';
  custom.append(picker);

  // Show a colour as chosen (ring on its swatch, or on the custom circle).
  const show = (color) => {
    dot.style.background = color;
    picker.value = color;
    let found = false;
    for (const b of swatches.querySelectorAll('button')) {
      const on = b.dataset.color === color;
      b.classList.toggle('on', on);
      found ||= on;
    }
    custom.classList.toggle('on', !found);
  };
  const choose = (color) => { show(color); window.api.setCalendar(id, { color }); };

  for (const color of PALETTE) {
    const b = el('button');
    b.type = 'button';
    b.dataset.color = color;
    b.title = color;
    b.style.background = color;
    b.style.color = color; // ring colour when chosen
    b.onclick = () => choose(color);
    swatches.append(b);
  }
  swatches.append(custom);
  picker.oninput = () => { dot.style.background = picker.value; }; // preview while picking
  picker.onchange = () => choose(picker.value);

  tick.onchange = () => {
    box.classList.toggle('off', !tick.checked);
    window.api.setCalendar(id, { on: tick.checked });
  };

  show(cal.color);
  box.append(line, swatches);
  return box;
}

window.api.calendars().then((cals) => {
  $('list').replaceChildren(...Object.entries(cals).map(([id, cal]) => row(id, cal)));
});
