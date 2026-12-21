// Work calendar: runs outlook.ps1 (classic Outlook's COM object model) in a
// hidden PowerShell and reads its JSON from stdout. The events stay in memory:
// nothing is written to disk or sent anywhere. New events are saved into
// Outlook itself, which syncs them like any event you make there.
const { execFile } = require('child_process');
const path = require('path');

// Inside the installed app the script is unpacked from app.asar (see package.json).
const SCRIPT = path.join(__dirname, 'outlook.ps1').replace('app.asar', 'app.asar.unpacked');
const TIMEOUT = 60 * 1000; // long enough to answer Outlook's access prompt

function run(args) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args],
      { windowsHide: true, timeout: TIMEOUT, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => {
        let j = null;
        try { j = JSON.parse(stdout.trim().split(/\r?\n/).pop()); } catch {}
        if (j?.ok) return resolve(j);
        const e = new Error(j?.message || (err?.killed
          ? 'Outlook didn\'t answer. If it shows an "allow access" prompt, click Allow, then Retry.'
          : `Couldn't read Outlook: ${err?.message || 'no answer'}`));
        e.code = j?.code || (err?.killed ? 'timeout' : 'com');
        reject(e);
      });
  });
}

const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Events between two local Dates (whole days).
async function getEvents(from, to) {
  const j = await run(['-From', isoLocal(from), '-To', isoLocal(to)]);
  return (j.events || []).map((e) => ({
    id: e.id, source: 'work', title: e.title || '(No subject)',
    start: e.start, end: e.end, allDay: e.allDay, location: e.location || '', recurring: e.recurring,
  }));
}

// Show an item in Outlook. start picks the occurrence of a recurring event.
const openItem = (id, start) => run(['-Open', id, ...(start ? ['-Start', start] : [])]);

// Save a new appointment: { title, location, allDay, start, end } (local
// "yyyy-mm-ddThh:mm"; all-day end exclusive). Outlook syncs it as usual.
const addEvent = (ev) => run(['-Add', Buffer.from(JSON.stringify(ev), 'utf8').toString('base64')]);

// Edit event window: read one item (the clicked occurrence) and save changes.
const getEvent = (id, start) => run(start ? ['-Get', id, '-Start', start] : ['-Get', id]).then((r) => r.event);
const updateEvent = (ev) => run(['-Update', Buffer.from(JSON.stringify(ev), 'utf8').toString('base64')]);

module.exports = { getEvents, openItem, addEvent, getEvent, updateEvent };
