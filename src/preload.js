// The only bridge between the pages and the main process.
// No token, Outlook ID or Google link ever crosses it towards the page
// (events carry only a key that main maps back to the event).
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, v) => fn(v));

contextBridge.exposeInMainWorld('api', {
  settings: () => ipcRenderer.invoke('settings'),
  setView: (view) => ipcRenderer.send('set-view', view),
  setFilter: (filter) => ipcRenderer.send('set-filter', filter),
  setMonth: (y, m) => ipcRenderer.send('set-month', y, m),
  refresh: (sources) => ipcRenderer.send('refresh', sources),
  menu: () => ipcRenderer.send('menu'),
  toDesktop: () => ipcRenderer.send('to-desktop'),
  setLook: (look) => ipcRenderer.send('set-look', look),
  onOpenLook: on('open-look'),
  onOpenHotkey: on('open-hotkey'),
  editHotkey: (editing) => ipcRenderer.send('hotkey-edit', editing),
  setHotkey: (accel) => ipcRenderer.invoke('set-hotkey', accel),
  openEvent: (key) => ipcRenderer.invoke('open-event', key),
  openSetup: () => ipcRenderer.send('open-setup'),
  openSettings: () => ipcRenderer.send('open-settings'),
  openNewEvent: (date) => ipcRenderer.send('open-new-event', date),
  // Connect window (towards main only).
  connectGoogle: (form) => ipcRenderer.invoke('connect-google', form),
  googleStatus: () => ipcRenderer.invoke('google-status'),
  // Calendars and colours window.
  calendars: () => ipcRenderer.invoke('calendars'),
  setCalendar: (id, patch) => ipcRenderer.send('set-calendar', id, patch),
  // New event window.
  newEventInfo: () => ipcRenderer.invoke('new-event-info'),
  addEvent: (form) => ipcRenderer.invoke('add-event', form),
  openEditEvent: (key) => ipcRenderer.send('open-edit-event', key),
  openEditingEvent: () => ipcRenderer.invoke('open-editing-event'),
  onNewEventDate: on('new-event-date'),
  onData: on('data'),
  onLoading: on('loading'),
  onSettings: on('settings'),
  onBackdrop: on('backdrop'),
});
