// Main process: windows, tray, menu, settings and all calendar reads.
// Window / tray / shortcut / desktop-layer code is the same as Notion Desk Widget.
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, powerMonitor, screen, shell, systemPreferences } = require('electron');
const os = require('os');
const path = require('path');
const backdrop = require('./backdrop');
const google = require('./google');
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

// Transparency presets in the ⋯ menu.
const PRESETS = [
  { label: 'Low', blur: true, opacity: 60 },
  { label: 'Medium', blur: true, opacity: 20 },
  { label: 'High', blur: false, opacity: 55 },
  { label: 'Transparent', blur: false, opacity: 10 },
];

let widget = null, setup = null, tray = null, timer = null, quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWidget());

// ---------- Widget window ----------

// inFront: show it above other windows (when the user just acted on it);
// otherwise show it quietly (at start-up).
function createWidget(inFront = false) {
  const s = store.get();
  const b = s.bounds || cornerBounds('top-right', { width: 340, height: 430 });
  material = materialFor(s);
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
  win.once('ready-to-show', () => {
    if (inFront) { win.show(); win.focus(); } else win.showInactive();
    applyPlace();
  });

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
const seeThrough = () => materialFor(store.get()) === 'clear' && store.get().opacity < 50;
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

// ⤓ button: put the widget on the desktop.
function toDesktop() {
  store.set({ place: 'desktop' });
  applyPlace();
}

// Save a new look; recreate the window only if blur was switched on/off.
function setLook(look) {
  const blur = !!look.blur;
  const opacity = Math.max(0, Math.min(100, Math.round(Number(look.opacity) || 0)));
  store.set({ blur, opacity });
  backdropSoon();
  if (materialFor(store.get()) === material) return pushSettings();
  const old = widget;
  createWidget(true);
  if (look.reopen) widget.webContents.once('did-finish-load', () => send('open-look'));
  old.destroy();
}

// Tray icon / second launch: bring the widget in front of every app.
function showWidget() {
  store.set({ place: 'front' });
  if (!widget || widget.isDestroyed()) return createWidget(true);
  if (widget.isMinimized()) widget.restore();
  widget.show();
  applyPlace();
  widget.focus();
}

// Keyboard shortcut (⋯ → Keyboard shortcut…): in front of the apps <-> on the desktop.
// "In front" is where you see it: kept over apps, or just showing over them
// (e.g. after you clicked it), so the shortcut always sends it back then.
function toggleWidget() {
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
  return { view: s.view, filter: s.filter, hotkey: s.hotkey, opacity: s.opacity, blur: s.blur, canBlur: IS_WIN11, material, accent: '#' + (systemPreferences.getAccentColor?.() || '0078d4ff').slice(0, 6) };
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

// Last result per source: { events, error, code }. Events keep their Outlook
// EntryID / Google link here; the page only gets a key to ask main to open one.
const results = { work: null, personal: null, birthdays: null };
const opened = new Map(); // key -> event
let lastSent = null;

async function load(source, from, to) {
  if (source === 'work') return outlook.getEvents(from, to);
  const creds = await store.getGoogle();
  if (!creds) { const e = new Error('Connect your Google account to see personal events and birthdays.'); e.code = 'setup'; throw e; }
  if (source === 'personal') return google.getEvents(creds, from, to);
  return google.birthdaysBetween(await google.getBirthdays(creds), from, to);
}

let loading = 0, again = null;
// Refresh some sources (all by default). A failed source keeps its error;
// the others still show.
async function refresh(sources = Object.keys(results)) {
  if (!Array.isArray(sources)) sources = Object.keys(results);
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
      ...PRESETS.map((p) => ({
        label: p.label, type: 'radio', checked: s.blur === p.blur && s.opacity === p.opacity,
        click: () => setLook(p),
      })),
      { type: 'separator' },
      { label: 'Custom…', click: () => send('open-look') }, // slider panel in the widget
    ] },
    { label: 'Snap to top-right', click: () => snap('top-right') },
    { label: 'Snap to bottom-right', click: () => snap('bottom-right') },
    { type: 'separator' },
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

// ---------- Connect Google window ----------

function openSetup() {
  if (setup) return setup.focus();
  setup = new BrowserWindow({
    width: 440, height: 360, resizable: false, maximizable: false, minimizable: false,
    title: 'Connect Google account', icon: ICON, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  setup.loadFile(path.join(__dirname, 'renderer', 'setup.html'));
  setup.on('closed', () => { setup = null; });
}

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
    refresh(['personal', 'birthdays']);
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
