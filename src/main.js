// Main process: windows, tray, menu, settings, all calendar reads and the
// events you add.
// Window / tray / shortcut / desktop-layer code is the same as Notion Desk Widget.
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, powerMonitor, screen, shell, systemPreferences } = require('electron');
const os = require('os');
const path = require('path');
const backdrop = require('./backdrop');
const google = require('./google');
const holidays = require('./holidays');
const outlook = require('./outlook');
const store = require('./store');
const win32 = require('./win32');

// Windows 11 is build 22000+; only it supports Electron's acrylic material.
const IS_WIN11 = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22000;
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const REFRESH_MS = 5 * 60 * 1000;
const AGENDA_DAYS = 14;
const MARGIN = 16;

// Look = { blur, opacity }: opacity (0-100) is how solid the card's tint is.
// How the background is drawn:
//  'acrylic' - Windows 11 acrylic blur (blur on)
//  'clear'   - transparent window, no blur (blur off, and Windows 10)
// Electron can't switch acrylic off on a live window, so turning blur on/off
// recreates the window.
const materialFor = (s) => (IS_WIN11 && s.blur ? 'acrylic' : 'clear');
let material;

// The saved look (⋯ → Transparency) is for the desktop. Over your apps (tray,
// shortcut) the widget is blurred, like the "Low" preset, so it stays readable
// over busy windows. Picking a transparency while it's over apps shows it until
// the widget goes back to the desktop.
const FRONT_LOOK = { blur: true, opacity: 60 };
let frontLook = null; // a transparency picked while over apps
const look = () => {
  const s = store.get();
  if (s.place !== 'front') return { blur: s.blur, opacity: s.opacity };
  return frontLook || (IS_WIN11 ? FRONT_LOOK : { blur: false, opacity: Math.max(s.opacity, 75) });
};

// Transparency presets in the ⋯ menu.
const PRESETS = [
  { label: 'Low', blur: true, opacity: 60 },
  { label: 'Medium', blur: true, opacity: 20 },
  { label: 'High', blur: false, opacity: 55 },
  { label: 'Transparent', blur: false, opacity: 10 },
];

let widget = null, setup = null, settingsWin = null, newEvent = null, tray = null, timer = null, quitting = false;

// Date and time fields in pt-PT (dd/mm/aaaa, 24 h), whatever the Windows language.
app.commandLine.appendSwitch('lang', 'pt-PT');

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWidget());

// ---------- Widget window ----------

// inFront: show it above other windows (when the user just acted on it);
// otherwise show it quietly (at start-up).
// Windows being replaced (blur switched): closed as soon as the newest window
// is on screen. A set, so pressing the shortcut again mid-swap can't leave an
// old window behind.
const retired = new Set();

// inFront: show it above other windows; stayHidden: keep it hidden (it replaces
// a hidden one).
function createWidget(inFront = false, stayHidden = false) {
  const s = store.get();
  const b = s.bounds || cornerBounds('top-right', { width: 340, height: 430 });
  material = materialFor(look());
  const win = widget = new BrowserWindow({
    ...b,
    minWidth: 280, minHeight: 300,
    frame: false,
    resizable: true,
    title: 'Calendar Desk Widget',
    skipTaskbar: true, // only the tray icon, no taskbar button
    show: false,
    icon: ICON,
    // Blur: a normal (non-transparent) acrylic window, so Windows 11 rounds its
    // corners itself. No blur: a transparent window; the page draws 22px corners.
    ...(material === 'acrylic' ? { backgroundMaterial: 'acrylic', backgroundColor: '#00000000' } : { transparent: true }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // A new window (e.g. blur switched) gets the data already in memory.
  win.webContents.once('did-finish-load', () => {
    if (lastSent) sendData(); else refresh();
    if (lastBackdrop) send('backdrop', lastBackdrop);
    backdropSoon();
  });
  let isReady = false;
  const ready = () => {
    clearTimeout(readyT);
    if (isReady || win.isDestroyed()) return;
    isReady = true;
    if (widget !== win) { win.destroy(); return; } // a newer window took over
    if (stayHidden) { /* stays hidden */ } else if (inFront) { win.show(); win.focus(); } else win.showInactive();
    applyPlace();
    for (const w of retired) if (w !== win && !w.isDestroyed()) w.destroy();
    retired.clear();
  };
  win.once('ready-to-show', ready);
  const readyT = setTimeout(ready, 3000); // in case Electron never says it's ready

  // "Show desktop" (Win+D / three-finger swipe down) minimises every window.
  // The widget isn't minimised that way: bring it straight back in its place
  // (on the desktop, or in front). The Minimize menu item hides it instead.
  win.on('minimize', () => setTimeout(() => {
    if (win.isDestroyed()) return;
    win.restore();
    applyPlace();
  }, 150));

  // On the desktop: after you click it and then click another window, it goes
  // back down onto the desktop (instead of floating between apps).
  win.on('blur', () => { if (store.get().place === 'desktop') setTimeout(applyPlace, 0); });

  // Remember position and size (debounced).
  let saveT;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set({ bounds: win.getBounds() }), 400); };
  win.on('moved', save);
  win.on('resized', save);
  win.on('moved', backdropSoon);
  win.on('resized', backdropSoon);
  // Alt+F4 only hides it; Quit is in
  // the ⋯ menu and the tray. The tray icon brings it back.
  win.on('close', (e) => { if (!quitting && widget === win) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { if (widget === win) widget = null; });
}

// Where the widget lives (saved between runs):
//  'desktop' - on the wallpaper, behind every app (⤓ button)
//  'front'   - above every app, even when you click them (opened from the tray)
// See-through mode (no blur, under 50 %): the page picks dark or white text
// from how bright the backdrop is (see backdrop.js).
const seeThrough = () => materialFor(look()) === 'clear' && look().opacity < 50;
let lastBackdrop = null, measuring = false, backdropT;
async function checkBackdrop() {
  if (measuring || !seeThrough() || !widget || widget.isDestroyed() || !widget.isVisible()) return;
  measuring = true;
  try {
    const b = await backdrop.measure(widget, lastBackdrop);
    if (b && b !== lastBackdrop) { lastBackdrop = b; send('backdrop', b); }
  } catch (e) { console.warn('backdrop:', e.message); }
  finally { measuring = false; }
}
function backdropSoon() { clearTimeout(backdropT); backdropT = setTimeout(checkBackdrop, 500); }

function applyPlace() {
  backdropSoon();
  if (!widget || widget.isDestroyed()) return;
  if (store.get().place === 'front') {
    widget.setAlwaysOnTop(true, 'floating');
  } else {
    widget.setAlwaysOnTop(false);
    win32.toDesktopLayer(widget);
  }
}

// Draw the current look(). Blur switched on/off needs a new window: it opens
// in the same place and the old one goes once the new one is showing (so the
// widget doesn't blink). Returns true if the window was replaced.
function applyLook(inFront, then) {
  backdropSoon();
  if (!widget || widget.isDestroyed()) return false;
  if (materialFor(look()) === material) { pushSettings(); return false; }
  const shown = widget.isVisible() || retired.size > 0;
  retired.add(widget);
  createWidget(inFront, !shown && !inFront);
  if (then) widget.webContents.once('did-finish-load', then);
  return true;
}

// ⤓ button / shortcut: put the widget on the desktop, in the desktop look.
function toDesktop() {
  store.set({ place: 'desktop' });
  frontLook = null;
  if (!applyLook(false)) applyPlace();
}

// Transparency picked (menu or Custom panel): it's the desktop look. Over apps
// it also shows now, until the widget goes back to the desktop.
function setLook(l) {
  const blur = !!l.blur;
  const opacity = Math.max(0, Math.min(100, Math.round(Number(l.opacity) || 0)));
  store.set({ blur, opacity });
  if (store.get().place === 'front') frontLook = { blur, opacity };
  applyLook(true, l.reopen ? () => send('open-look') : null);
}

// Tray icon / second launch / shortcut: bring the widget in front of every
// app, blurred.
function showWidget() {
  if (store.get().place !== 'front') frontLook = null;
  store.set({ place: 'front' });
  if (!widget || widget.isDestroyed()) return createWidget(true);
  if (applyLook(true)) return; // blur switched: the new window shows itself in front
  if (widget.isMinimized()) widget.restore();
  widget.show();
  applyPlace();
  widget.focus();
}

// Keyboard shortcut (⋯ → Keyboard shortcut…): in front of the apps <-> on the desktop.
// "In front" is where you see it: kept over apps, or just showing over them
// (e.g. after you clicked it), so the shortcut always sends it back then.
function toggleWidget() {
  // Mid-swap the new window isn't on screen yet: go by where it's going.
  if (retired.size > 0) return store.get().place === 'front' ? toDesktop() : showWidget();
  const shown = widget && !widget.isDestroyed() && widget.isVisible();
  if (shown && (store.get().place === 'front' || win32.overApps(widget))) toDesktop();
  else showWidget();
}

// Register a shortcut for the whole of Windows. False if another app has it.
function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  try { return globalShortcut.register(accel, toggleWidget); }
  catch { return false; } // not a valid shortcut
}

// What the shortcut panel may save: modifiers + one key, with Ctrl, Alt or Win
// in it (an F-key may go alone), so it can't steal ordinary typing.
const HOTKEY_RE = /^(?=.*(Ctrl|Alt|Super)\+|(Shift\+)?F\d)((Ctrl|Alt|Shift|Super)\+)*([A-Z0-9]|F\d{1,2}|num\d|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete)$/;

// Minimize (⋯ menu / tray menu): hide until the tray icon is clicked.
function minimizeWidget() {
  if (widget && !widget.isDestroyed()) widget.hide();
}

// Bounds for a corner of the display the widget is on.
function cornerBounds(corner, size) {
  const disp = widget ? screen.getDisplayMatching(widget.getBounds()) : screen.getPrimaryDisplay();
  const wa = disp.workArea;
  const x = wa.x + wa.width - size.width - MARGIN;
  const y = corner === 'top-right' ? wa.y + MARGIN : wa.y + wa.height - size.height - MARGIN;
  return { x, y, width: size.width, height: size.height };
}

function snap(corner) {
  const { width, height } = widget.getBounds();
  widget.setBounds(cornerBounds(corner, { width, height }));
  store.set({ bounds: widget.getBounds() });
}

function send(channel, payload) {
  if (widget && !widget.isDestroyed()) widget.webContents.send(channel, payload);
}

// Settings the renderer needs to draw itself.
const viewSettings = () => {
  const s = store.get();
  const l = look();
  return { view: s.view, filter: s.filter, hotkey: s.hotkey, opacity: l.opacity, blur: l.blur, canBlur: IS_WIN11, material, calendars: store.calendars(), accent: '#' + (systemPreferences.getAccentColor?.() || '0078d4ff').slice(0, 6) };
};

// ---------- Data (in memory only) ----------

// Month shown in the Month view; the fetched range covers it and the agenda.
const now = new Date();
let month = { y: now.getFullYear(), m: now.getMonth() };

function range() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const first = new Date(month.y, month.m, 1);
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() + 6) % 7)); // Monday
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridStart.getDate() + 42);
  const agendaEnd = new Date(today); agendaEnd.setDate(today.getDate() + AGENDA_DAYS + 1);
  return { from: gridStart < today ? gridStart : today, to: gridEnd > agendaEnd ? gridEnd : agendaEnd };
}

// Last result per calendar: { events, error, code }. Events keep their Outlook
// EntryID / Google link here; the page only gets a key to ask main to open one.
// A calendar switched off in Settings isn't read at all (its result is null).
const results = { work: null, personal: null, birthday: null, holiday: null };
const opened = new Map(); // key -> event
let lastSent = null;
const enabled = () => Object.keys(results).filter((id) => store.calendars()[id].on);

async function load(source, from, to) {
  if (source === 'work') return outlook.getEvents(from, to);
  if (source === 'holiday') return holidays.between(from, to);
  const creds = await store.getGoogle();
  if (!creds) { const e = new Error('Connect your Google account to see personal events and birthdays.'); e.code = 'setup'; throw e; }
  if (source === 'personal') return google.getEvents(creds, from, to);
  return google.birthdaysBetween(await google.getBirthdays(creds), from, to);
}

let loading = 0, again = null;
// Refresh some calendars (all that are on by default). A failed one keeps
// its error; the others still show.
async function refresh(sources) {
  const on = enabled();
  sources = Array.isArray(sources) ? sources.filter((s) => on.includes(s)) : on;
  if (!sources.length) return sendData();
  if (loading) { again = [...new Set([...(again || []), ...sources])]; return; }
  loading++;
  send('loading', true);
  const { from, to } = range();
  await Promise.all(sources.map(async (src) => {
    try { results[src] = { events: await load(src, from, to) }; }
    catch (e) { results[src] = { events: results[src]?.events || [], error: e.message, code: e.code || 'api' }; }
  }));
  loading--;
  send('loading', false);
  sendData();
  if (again) { const s = again; again = null; refresh(s); }
}

function sendData() {
  opened.clear();
  const events = [], errors = {};
  for (const [src, r] of Object.entries(results)) {
    if (!r) continue;
    if (r.error) errors[src] = { message: r.error, code: r.code };
    for (const e of r.events) {
      const key = String(opened.size);
      opened.set(key, e);
      events.push({ key, source: e.source, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location || '', age: e.age ?? null });
    }
  }
  lastSent = Date.now();
  send('data', { events, errors, updated: lastSent, month });
}

// Click on an event: work events open in Outlook, Google ones in the browser.
ipcMain.handle('open-event', async (_e, key) => {
  const ev = opened.get(String(key));
  if (!ev) return { ok: false };
  try {
    if (ev.source === 'holiday') return { ok: true }; // nothing to open
    if (ev.source === 'work') await outlook.openItem(ev.id, ev.recurring ? ev.start.replace('T', ' ') : '');
    else if (/^https:\/\/(www\.google\.com\/calendar|calendar\.google\.com|contacts\.google\.com)\//.test(ev.url)) shell.openExternal(ev.url);
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
});

ipcMain.handle('settings', () => viewSettings());
ipcMain.on('set-view', (_e, view) => store.set({ view: view === 'month' ? 'month' : 'agenda' }));
ipcMain.on('set-filter', (_e, f) => store.set({ filter: ['work', 'personal'].includes(f) ? f : 'all' }));
ipcMain.on('set-month', (_e, y, m) => {
  const d = new Date(Number(y), Number(m), 1);
  if (isNaN(d)) return;
  month = { y: d.getFullYear(), m: d.getMonth() };
  refresh();
});
ipcMain.on('refresh', (_e, sources) => refresh(sources));
ipcMain.on('menu', () => buildMenu().popup({ window: widget }));
ipcMain.on('set-look', (_e, look) => setLook(look));
ipcMain.on('to-desktop', () => toDesktop());
ipcMain.on('open-setup', () => openSetup());
ipcMain.on('open-settings', () => openSettings());
ipcMain.on('open-new-event', (_e, date) => openNewEvent(date));
ipcMain.on('open-edit-event', (_e, key) => openEditEvent(String(key)));

// Shortcut panel: pause the current shortcut while you press keys, so pressing
// it there doesn't move the widget; put it back when the panel closes.
ipcMain.on('hotkey-edit', (_e, editing) => (editing ? globalShortcut.unregisterAll() : registerHotkey(store.get().hotkey)));
ipcMain.handle('set-hotkey', (_e, accel) => {
  accel = String(accel || '');
  if (!HOTKEY_RE.test(accel)) return { ok: false, message: 'Use Ctrl, Alt or Win with a letter, number or F-key.' };
  // (If it fails, the old one comes back when the panel closes.)
  if (!registerHotkey(accel)) return { ok: false, message: `${accel.replace('Super', 'Win')} is taken by another app. Try another.` };
  store.set({ hotkey: accel });
  tray.setContextMenu(trayMenu()); // shows the new shortcut
  pushSettings();
  return { ok: true };
});

// ---------- ⋯ menu and tray ----------

function buildMenu(connected = googleConnected) {
  const s = store.get();
  return Menu.buildFromTemplate([
    { label: 'Transparency', submenu: [
      { label: 'On the desktop (over apps it blurs)', enabled: false },
      ...PRESETS.map((p) => ({
        label: p.label, type: 'radio', checked: look().blur === p.blur && look().opacity === p.opacity,
        click: () => setLook(p),
      })),
      { type: 'separator' },
      { label: 'Custom…', click: () => send('open-look') }, // slider panel in the widget
    ] },
    { label: 'Snap to top-right', click: () => snap('top-right') },
    { label: 'Snap to bottom-right', click: () => snap('bottom-right') },
    { type: 'separator' },
    { label: 'New event…', click: () => openNewEvent() },
    { label: 'Calendars and colours…', click: openSettings },
    { label: 'Keyboard shortcut…', accelerator: s.hotkey, registerAccelerator: false, click: () => send('open-hotkey') },
    { label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }) },
    { label: connected ? 'Change Google account…' : 'Connect Google account…', click: openSetup },
    { label: 'Refresh', click: () => refresh() },
    { type: 'separator' },
    { label: 'Minimize', click: minimizeWidget },
    { label: 'Quit', click: () => app.quit() },
  ]);
}
let googleConnected = false; // label of the menu item, updated on start and sign-in

const pushSettings = () => send('settings', viewSettings());

function createTray() {
  // Tray icon: an .ico with every size, drawn sharp for each (see scripts/make-icon.js).
  tray = new Tray(path.join(__dirname, 'tray', 'tray.ico'));
  tray.setToolTip('Calendar Desk Widget');
  tray.setContextMenu(trayMenu());
  tray.on('click', showWidget);
}

const trayMenu = () => Menu.buildFromTemplate([
  { label: 'Show', accelerator: store.get().hotkey, registerAccelerator: false, click: showWidget },
  { label: 'Minimize', click: minimizeWidget },
  { label: 'Refresh', click: () => refresh() },
  { type: 'separator' },
  { label: 'Quit', click: () => app.quit() },
]);

// ---------- Small windows: Connect Google, Calendars and colours, New event ----------

// A plain fixed-size window for one page; onClosed clears its variable.
function smallWindow(file, title, width, height, onClosed) {
  const win = new BrowserWindow({
    width, height, resizable: false, maximizable: false, minimizable: false,
    title, icon: ICON, autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', file));
  win.once('ready-to-show', () => win.show());
  win.on('closed', onClosed);
  return win;
}

function openSetup() {
  if (setup) return setup.focus();
  setup = smallWindow('setup.html', 'Connect Google account', 440, 360, () => { setup = null; });
}

function openSettings() {
  if (settingsWin) return settingsWin.focus();
  settingsWin = smallWindow('settings.html', 'Calendars and colours', 420, 430, () => { settingsWin = null; });
}

// Calendars window: switch a calendar on/off or give it a colour (live).
ipcMain.handle('calendars', () => store.calendars());
ipcMain.on('set-calendar', (_e, id, patch) => {
  if (!(id in results)) return;
  const cur = store.calendars()[id];
  const next = {
    on: typeof patch?.on === 'boolean' ? patch.on : cur.on,
    color: /^#[0-9a-f]{6}$/i.test(patch?.color || '') ? patch.color.toLowerCase() : cur.color,
  };
  store.setCalendar(id, next);
  pushSettings();
  if (next.on && !cur.on) refresh([id]);
  if (!next.on && cur.on) { results[id] = null; sendData(); }
});

// New event window. date: the day it starts on ("yyyy-mm-dd"), e.g. the day
// picked in the month grid; today when none.
let newEventDate = null;
let editing = null; // the event open in Edit event: { key, ev, occurrence }
function openNewEvent(date) {
  newEventDate = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : null;
  if (newEvent && !editing) { newEvent.webContents.send('new-event-date', newEventDate); return newEvent.focus(); }
  newEvent?.destroy();
  editing = null;
  const win = newEvent = smallWindow('event.html', 'New event', 420, 640, () => { if (newEvent === win) { newEvent = null; editing = null; } });
}

// Click on a work or personal event: the same window, filled in, to edit it.
function openEditEvent(key) {
  const ev = opened.get(key);
  if (!ev || !['work', 'personal'].includes(ev.source)) return;
  newEvent?.destroy();
  editing = { key, ev, occurrence: false };
  const win = newEvent = smallWindow('event.html', 'Edit event', 420, 680, () => { if (newEvent === win) { newEvent = null; editing = null; } });
}

const pad2 = (n) => String(n).padStart(2, '0');

// What the window offers: the calendars you can add to (work and personal, if
// on); for Edit event, the event's own calendar and its fields.
ipcMain.handle('new-event-info', async () => {
  const c = store.calendars();
  const cal = (id) => ({ id, name: id === 'work' ? 'Work' : 'Personal', color: c[id].color });
  if (!editing) {
    const calendars = ['work', 'personal'].filter((id) => c[id].on).map(cal);
    return { calendars, last: store.get().lastCalendar, date: newEventDate };
  }
  const { ev } = editing;
  const base = { edit: true, calendars: [cal(ev.source)], last: ev.source, source: ev.source };
  try {
    let d;
    if (ev.source === 'work') d = await outlook.getEvent(ev.id, ev.recurring ? ev.start.replace('T', ' ') : '');
    else {
      const creds = await store.getGoogle();
      if (!creds) throw Object.assign(new Error('Connect your Google account first.'), { code: 'setup' });
      d = await google.getEvent(creds, ev.id);
    }
    editing.occurrence = !!d.occurrence;
    // All-day: the form shows the last day; the calendars keep the day after.
    let endDate = d.end.slice(0, 10);
    if (d.allDay) { const x = new Date(`${endDate}T00:00`); x.setDate(x.getDate() - 1); endDate = `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; }
    // Alerts: Outlook has one reminder (-1 = none); Google 'default' or minutes.
    const alerts = ev.source === 'work' ? [d.reminder < 0 ? 'none' : d.reminder]
      : d.alerts === 'default' ? ['default'] : d.alerts.length ? [...d.alerts].sort((a, b) => a - b) : ['none'];
    return { ...base, event: {
      title: d.title, location: d.location || '', notes: d.notes || '', allDay: d.allDay,
      startDate: d.start.slice(0, 10), startTime: d.start.slice(11, 16),
      endDate, endTime: d.end.slice(11, 16),
      busy: d.free ? 'free' : 'busy', alerts: alerts.map(String),
      invitees: (d.invitees || []).join(', '),
      occurrence: !!d.occurrence, invited: !!d.invited,
    } };
  } catch (e) { return { ...base, failed: e.message, code: e.code }; }
});

// Edit event: open it in Outlook / Google instead (the button in the window).
ipcMain.handle('open-editing-event', async () => {
  if (!editing) return { ok: false };
  const ev = editing.ev;
  try {
    if (ev.source === 'work') await outlook.openItem(ev.id, ev.recurring ? ev.start.replace('T', ' ') : '');
    else if (/^https:\/\/(www\.google\.com\/calendar|calendar\.google\.com)\//.test(ev.url)) shell.openExternal(ev.url);
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
});

const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const REPEATS = { daily: ['daily', 1], weekly: ['weekly', 1], biweekly: ['weekly', 2], monthly: ['monthly', 1], yearly: ['yearly', 1] };
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
// An alert from the form: 'default' (the calendar's own), 'none', or minutes before.
const alertOf = (v) => (v === 'default' || v === 'none' ? v : Number.isInteger(Number(v)) && v >= 0 && v <= 40320 ? Number(v) : 'none');

// Add: { calendar, title, location, allDay, startDate, startTime, endDate, endTime,
// repeat, until, invitees, busy, alerts, notes, url }.
// Work goes into Outlook, personal into your primary Google calendar.
ipcMain.handle('add-event', async (_e, f) => {
  const calendar = editing ? editing.ev.source : f?.calendar === 'personal' ? 'personal' : 'work';
  if (!store.calendars()[calendar].on) return { ok: false, message: 'That calendar is switched off in Calendars and colours.' };
  const title = String(f?.title || '').trim().slice(0, 255) || 'New event';
  const location = String(f?.location || '').trim().slice(0, 255);
  const allDay = !!f?.allDay;
  const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{2}:\d{2}$/;
  if (!DATE.test(f?.startDate) || !DATE.test(f?.endDate) || (!allDay && !(TIME.test(f?.startTime) && TIME.test(f?.endTime)))) {
    return { ok: false, message: 'Pick when it starts and ends.' };
  }
  let start, end;
  if (allDay) {
    const last = new Date(`${f.endDate}T00:00`);
    start = `${f.startDate}T00:00`;
    end = `${localIso(new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1))}T00:00`; // exclusive
  } else {
    start = `${f.startDate}T${f.startTime}`;
    end = `${f.endDate}T${f.endTime}`;
  }
  if (isNaN(new Date(start)) || isNaN(new Date(end)) || new Date(end) <= new Date(start)) return { ok: false, message: 'The event must end after it starts.' };

  const [repeat, interval] = REPEATS[f?.repeat] || [null, 1];
  const until = repeat && DATE.test(f?.until || '') ? f.until : null;
  if (until && until < f.startDate) return { ok: false, message: 'Repeat must end after the first event.' };
  const invitees = [...new Set(String(f?.invitees || '').split(/[,;\s]+/).filter(Boolean))];
  const bad = invitees.find((m) => !EMAIL.test(m));
  if (bad) return { ok: false, message: `"${bad.slice(0, 60)}" isn't an email address.` };
  if (invitees.length > 50) return { ok: false, message: 'Invite at most 50 people.' };
  const url = String(f?.url || '').trim();
  if (url && !/^https?:\/\/\S+$/i.test(url)) return { ok: false, message: 'The URL must start with http:// or https://.' };
  // Neither Outlook nor Google has a URL field: it goes under the notes.
  const notes = [String(f?.notes || '').trim().slice(0, 8000), url].filter(Boolean).join('\n\n');
  const alerts = (Array.isArray(f?.alerts) ? f.alerts : []).map(alertOf);
  try {
    const ev = {
      title, location, allDay, start, end, repeat, interval, until, invitees, notes,
      free: f?.busy === 'free',
      alert: alerts[0] ?? 'default',                                  // Outlook: one reminder
      alerts: alerts.filter((a) => typeof a === 'number'),             // Google: up to two
    };
    if (editing) {
      // Edit: one occurrence of a repeating event keeps its series' repeat.
      if (editing.occurrence) Object.assign(ev, { repeat: null, until: null });
      if (calendar === 'work') await outlook.updateEvent({ ...ev, id: editing.ev.id, at: editing.ev.recurring ? editing.ev.start.replace('T', ' ') : '' });
      else {
        const creds = await store.getGoogle();
        if (!creds) return { ok: false, code: 'setup', message: 'Connect your Google account first.' };
        await google.updateEvent(creds, editing.ev.id, ev, editing.occurrence);
      }
    } else if (calendar === 'work') await outlook.addEvent(ev);
    else {
      const creds = await store.getGoogle();
      if (!creds) return { ok: false, code: 'setup', message: 'Connect your Google account first.' };
      await google.addEvent(creds, ev);
    }
    if (!editing) store.set({ lastCalendar: calendar });
    newEvent?.close();
    refresh([calendar]);
    return { ok: true };
  } catch (e) { return { ok: false, code: e.code, message: e.message }; }
});

// Client ID / secret from your Google Cloud project -> browser sign-in ->
// refresh token stored encrypted. Empty fields keep the saved ones.
ipcMain.handle('connect-google', async (_e, form) => {
  const old = await store.getGoogle();
  const clientId = String(form?.clientId || '').trim() || old?.clientId;
  const clientSecret = String(form?.clientSecret || '').trim() || old?.clientSecret;
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId || '')) return { ok: false, message: 'Paste the Client ID (it ends in .apps.googleusercontent.com).' };
  if (!clientSecret) return { ok: false, message: 'Paste the Client secret.' };
  try {
    const { refreshToken } = await google.signIn({ clientId, clientSecret });
    await store.setGoogle({ clientId, clientSecret, refreshToken });
    google.forget();
    googleConnected = true;
    setup?.close();
    refresh(['personal', 'birthday']);
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
});
ipcMain.handle('google-status', async () => {
  const g = await store.getGoogle();
  return { connected: !!g?.refreshToken, clientId: g?.clientId || '' };
});

// ---------- Start ----------

app.whenReady().then(async () => {
  googleConnected = !!(await store.getGoogle());
  createWidget();
  createTray();
  // On the desktop: follow the desktop whenever the active window changes
  // (Show desktop lifts the desktop above all apps; restoring puts it back).
  // (Not when the widget itself became active: it stays up until you click away.)
  win32.onActiveWindowChange((active) => {
    if (store.get().place === 'desktop' && widget?.isVisible() && active !== win32.hwndOf(widget)) applyPlace();
  });
  const { hotkey } = store.get();
  if (!registerHotkey(hotkey)) console.warn(hotkey + ' is already used by another app');
  timer = setInterval(() => refresh(), REFRESH_MS);
  setInterval(checkBackdrop, 10 * 1000); // apps behind it change too
  powerMonitor.on('resume', () => setTimeout(() => refresh(), 5000)); // give Wi-Fi a moment after wake
  systemPreferences.on?.('accent-color-changed', pushSettings);
});

app.on('window-all-closed', (e) => e.preventDefault?.()); // keep running in the tray
app.on('before-quit', () => { quitting = true; clearInterval(timer); });
app.on('will-quit', () => globalShortcut.unregisterAll());
