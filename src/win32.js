// Win32 helper through koffi to put the widget on the desktop: just above
// the wallpaper/icons, behind every app window. If koffi can't load,
// toDesktopLayer returns false.
let api = null, koffi = null;

try {
  koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const WinEventProc = koffi.proto('void __stdcall WinEventProc(intptr hook, uint32 event, intptr hwnd, long obj, long child, uint32 thread, uint32 time)');
  api = {
    SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr hWnd, intptr after, int x, int y, int cx, int cy, uint flags)'),
    FindWindowW: user32.func('intptr __stdcall FindWindowW(str16 cls, str16 title)'),
    GetWindow: user32.func('intptr __stdcall GetWindow(intptr hWnd, uint cmd)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr hWnd, _Out_ uint16_t *buf, int max)'),
    IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(intptr hWnd)'),
    GetWindowTextLengthW: user32.func('int __stdcall GetWindowTextLengthW(intptr hWnd)'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(intptr hWnd, _Out_ uint16_t *buf, int max)'),
    DwmGetWindowAttribute: koffi.load('dwmapi.dll').func('long __stdcall DwmGetWindowAttribute(intptr hWnd, uint32 attr, _Out_ int *value, uint32 size)'),
    SetWinEventHook: user32.func('intptr __stdcall SetWinEventHook(uint32 min, uint32 max, intptr mod, WinEventProc *cb, uint32 pid, uint32 tid, uint32 flags)'),
    WinEventProcPtr: koffi.pointer(WinEventProc),
  };
} catch (e) {
  console.warn('koffi unavailable:', e.message);
}

// Calls fn(activeHwnd) whenever the active window changes (another app clicked, "Show
// desktop", windows restored...). fn runs later from the event loop, never
// inside the native callback, so native calls are never nested.
let hookCb = null; // kept referenced so it isn't garbage-collected
function onActiveWindowChange(fn) {
  if (!api || hookCb) return;
  const EVENT_SYSTEM_FOREGROUND = 3, WINEVENT_OUTOFCONTEXT = 0;
  // Run it again a little later too: when Windows leaves "Show desktop" (apps
  // restored, an app opened from Alt+Space...), it moves the desktop back down
  // only after the active window changed, which would leave the widget over apps.
  hookCb = koffi.register((_hook, _event, hwnd) => {
    for (const ms of [60, 400, 1500]) setTimeout(() => fn(BigInt(hwnd)), ms);
  }, api.WinEventProcPtr);
  api.SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, 0, hookCb, 0, 0, WINEVENT_OUTOFCONTEXT);
}

const HWND_TOP = 0;
const GW_HWNDPREV = 3;
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10;

const hwndOf = (win) => win.getNativeWindowHandle().readBigUInt64LE(0);

function className(h) {
  const buf = new Uint16Array(64);
  const n = api.GetClassNameW(h, buf, 64);
  return String.fromCharCode(...buf.slice(0, n));
}

function windowText(h) {
  const buf = new Uint16Array(64);
  const n = api.GetWindowTextW(h, buf, 64);
  return String.fromCharCode(...buf.slice(0, n));
}

// The desktop is Progman plus WorkerW windows (wallpaper). Normally they're at
// the bottom of the window stack, but "Show desktop" on Windows 11 lifts them
// above every app. Either way, place the widget right above them, so it's
// behind the apps normally and still visible on a shown desktop.
// Windows can call back into the app while SetWindowPos runs; a second native
// call made from inside the first crashes, so never nest them.
let busy = false;
function toDesktopLayer(win) {
  if (!api) return false;
  if (busy) return true;
  busy = true;
  try {
    const me = BigInt(hwndOf(win));
    let desk = BigInt(api.FindWindowW('Progman', null));
    if (!desk) return false;
    // Climb over WorkerW windows sitting just above Progman.
    for (let prev = BigInt(api.GetWindow(desk, GW_HWNDPREV)); prev && className(prev) === 'WorkerW'; prev = BigInt(api.GetWindow(prev, GW_HWNDPREV))) desk = prev;
    const above = BigInt(api.GetWindow(desk, GW_HWNDPREV)); // first window above the desktop
    if (above === me) return true; // already there
    // "Insert after X" = place just below X, i.e. just above the desktop.
    return api.SetWindowPos(me, above || HWND_TOP, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
  } finally {
    busy = false;
  }
}

// True if an app window is under the widget, i.e. it's showing over apps
// rather than on the desktop. (Walks down the stack until the desktop.)
// Other desk widgets (e.g. Notion Desk Widget) live on the desktop too, so
// they don't count as apps.
const GW_HWNDNEXT = 2, DWMWA_CLOAKED = 14;
function overApps(win) {
  if (!api) return false;
  for (let h = BigInt(api.GetWindow(BigInt(hwndOf(win)), GW_HWNDNEXT)); h; h = BigInt(api.GetWindow(h, GW_HWNDNEXT))) {
    const cls = className(h);
    if (cls === 'Progman' || cls === 'WorkerW') return false;
    const cloaked = [0]; // hidden by Windows (e.g. on another virtual desktop)
    api.DwmGetWindowAttribute(h, DWMWA_CLOAKED, cloaked, 4);
    if (api.IsWindowVisible(h) && !cloaked[0] && api.GetWindowTextLengthW(h) > 0 && !/Desk Widget$/.test(windowText(h))) return true;
  }
  return false;
}

module.exports = { toDesktopLayer, onActiveWindowChange, overApps, hwndOf: (win) => BigInt(hwndOf(win)), available: () => !!api };
