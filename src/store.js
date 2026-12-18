// Settings (plain JSON) and the Google sign-in (encrypted with safeStorage /
// Windows DPAPI) in the app's userData folder. The Google client secret and
// refresh token are never stored as plain text. No calendar data is stored.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const dir = () => app.getPath('userData');
const settingsFile = () => path.join(dir(), 'settings.json');
const googleFile = () => path.join(dir(), 'google.bin');

const DEFAULTS = {
  view: 'agenda',            // agenda | month
  filter: 'all',             // all | work | personal
  blur: true,                // blur what's behind (Windows 11)
  opacity: 20,               // card tint, 0-100 %
  place: 'desktop',          // desktop (on the wallpaper) | front (over apps)
  hotkey: 'Ctrl+Alt+C',      // shortcut: in front of apps <-> on the desktop
  bounds: null,              // { x, y, width, height }
};

let settings = null;

function load() {
  if (settings) return settings;
  // Strip a byte-order mark in case the file was edited by hand.
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8').replace(/^﻿/, '')) }; }
  catch { settings = { ...DEFAULTS }; }
  return settings;
}

function set(patch) {
  Object.assign(load(), patch);
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}

// Google: { clientId, clientSecret, refreshToken }, or null if not connected.
async function getGoogle() {
  try { return JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(googleFile()))).result); }
  catch { return null; }
}

async function setGoogle(value) {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows encryption is not available.');
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(googleFile(), await safeStorage.encryptStringAsync(JSON.stringify(value)));
}

module.exports = { get: load, set, getGoogle, setGoogle };
