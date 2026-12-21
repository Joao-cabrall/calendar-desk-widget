// Google: sign-in (OAuth for desktop apps: loopback redirect + PKCE), reading
// Calendar (personal events) and People (birthdays), and adding events you
// make in the widget. Runs in the main process only; tokens never reach the page.
const crypto = require('crypto');
const http = require('http');
const { shell } = require('electron');

// Smallest scopes for what the widget does:
//  calendar.events.readonly - see events of your calendars (not settings or sharing)
//  calendar.events.owned    - add events to calendars you own (the widget only adds)
//  contacts.readonly        - your contacts' birthdays (with the year, when known)
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/contacts.readonly',
];
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const b64url = (buf) => buf.toString('base64url');

function apiError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

// ---------- Sign-in ----------

// Opens Google's consent page in the browser and waits for the redirect to a
// one-off server on 127.0.0.1. Resolves with { refreshToken }.
function signIn({ clientId, clientSecret }) {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  return new Promise((resolve, reject) => {
    let redirect;
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') { res.writeHead(404).end(); return; }
      const done = (msg) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<body style="font:16px Segoe UI;padding:40px">${msg}<br><br>You can close this tab.</body>`);
        server.close(); clearTimeout(timer);
      };
      if (url.searchParams.get('state') !== state) { done('Sign-in failed (bad state).'); return reject(apiError('auth', 'Sign-in failed. Try again.')); }
      if (url.searchParams.get('error')) { done('Sign-in cancelled.'); return reject(apiError('auth', 'Google sign-in was cancelled.')); }
      try {
        const tok = await tokenRequest({
          grant_type: 'authorization_code', code: url.searchParams.get('code'),
          client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, code_verifier: verifier,
        });
        if (!tok.refresh_token) throw apiError('auth', 'Google sent no refresh token. Remove the app at myaccount.google.com/permissions and connect again.');
        done('Calendar Desk Widget is connected to Google.');
        resolve({ refreshToken: tok.refresh_token, accessToken: tok.access_token, expires: Date.now() + tok.expires_in * 1000 });
      } catch (e) { done('Sign-in failed: ' + e.message); reject(e); }
    });
    // Give up after 5 minutes so the port isn't held forever.
    const timer = setTimeout(() => { server.close(); reject(apiError('auth', 'Sign-in timed out.')); }, 5 * 60 * 1000);
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${server.address().port}`;
      const q = new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '),
        code_challenge: challenge, code_challenge_method: 'S256', state,
        access_type: 'offline', prompt: 'consent', // always get a refresh token
      });
      shell.openExternal(`${AUTH_URL}?${q}`);
    });
  });
}

async function tokenRequest(params) {
  const r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // invalid_grant: token expired (app left in "Testing"?) or access removed.
    if (j.error === 'invalid_grant') throw apiError('reauth', 'Google sign-in expired. Use ⋯ → Connect Google account… again.');
    if (j.error === 'invalid_client') throw apiError('reauth', 'Google rejected the Client ID or secret. Check them in ⋯ → Connect Google account…');
    throw apiError('api', j.error_description || j.error || `Google error ${r.status}`);
  }
  return j;
}

// ---------- Access token (kept in memory only) ----------

let access = null; // { token, expires, for: refreshToken }

async function accessToken(creds) {
  if (access && access.for === creds.refreshToken && access.expires - 60000 > Date.now()) return access.token;
  const tok = await tokenRequest({
    grant_type: 'refresh_token', refresh_token: creds.refreshToken,
    client_id: creds.clientId, client_secret: creds.clientSecret,
  });
  access = { token: tok.access_token, expires: Date.now() + tok.expires_in * 1000, for: creds.refreshToken };
  return access.token;
}

// Request with retries: backoff on rate limits (429, 403 rate*) and, for reads,
// server errors. A POST isn't retried after a server error (it may have saved).
async function call(creds, url, { method = 'GET', body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, {
      method, body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${await accessToken(creds)}`, ...(body && { 'Content-Type': 'application/json' }) },
    });
    if (r.ok) return r.json();
    const j = await r.json().catch(() => ({}));
    const reason = j.error?.errors?.[0]?.reason || j.error?.status || '';
    const retry = r.status === 429 || (r.status >= 500 && method === 'GET') || (r.status === 403 && /rate|quota/i.test(reason));
    if (retry && attempt < 4) {
      const wait = Number(r.headers.get('retry-after')) * 1000 || 1000 * 2 ** attempt + Math.random() * 500;
      await new Promise((ok) => setTimeout(ok, wait));
      continue;
    }
    if (r.status === 401) { access = null; throw apiError('reauth', 'Google sign-in expired. Use ⋯ → Connect Google account… again.'); }
    if (r.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason + JSON.stringify(j))) {
      throw apiError('api', 'Turn on the Google Calendar API and People API in your Google Cloud project.');
    }
    // Signed in before adding events was allowed: sign in again to allow it.
    if (r.status === 403 && /insufficient/i.test(reason + (j.error?.message || ''))) {
      throw apiError('scope', 'Google needs your OK to add events. Reconnect Google and allow "create events".');
    }
    throw apiError(retry ? 'rate' : 'api', j.error?.message || `Google error ${r.status}`);
  }
}
const get = (creds, url) => call(creds, url);

// ---------- Calendar ----------

// Events of the primary calendar between two Dates. Birthdays come from
// People (below), so the Calendar's own birthday events are left out.
async function getEvents(creds, from, to) {
  const out = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({
      timeMin: from.toISOString(), timeMax: to.toISOString(),
      singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
    });
    for (const t of ['default', 'outOfOffice', 'focusTime', 'fromGmail']) q.append('eventTypes', t);
    if (pageToken) q.set('pageToken', pageToken);
    const j = await get(creds, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`);
    for (const e of j.items || []) {
      if (e.status === 'cancelled') continue;
      const allDay = !!e.start?.date;
      out.push({
        id: e.id,
        source: 'personal',
        title: e.summary || '(No title)',
        // All-day: Google's end date is exclusive, like Outlook's.
        start: allDay ? `${e.start.date}T00:00:00` : e.start.dateTime,
        end: allDay ? `${e.end.date}T00:00:00` : e.end.dateTime,
        allDay,
        location: e.location || '',
        url: e.htmlLink,
      });
    }
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

// The request body for an event. ev: { title, location, notes, allDay, start,
// end (local "yyyy-mm-ddThh:mm", all-day end exclusive), repeat
// (daily|weekly|monthly|yearly|null), interval, until ("yyyy-mm-dd"|null),
// invitees (emails), free, alert ('default'|'none'|minutes), alerts (minutes) }.
// withRepeat: false for one occurrence of a repeating event.
function eventBody(ev, withRepeat) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const when = (s) => (ev.allDay ? { date: s.slice(0, 10), dateTime: null } : { dateTime: `${s.slice(0, 16)}:00`, timeZone, date: null });
  let rrule;
  if (withRepeat && ev.repeat) {
    rrule = `RRULE:FREQ=${ev.repeat.toUpperCase()}${ev.interval > 1 ? `;INTERVAL=${ev.interval}` : ''}`;
    // UNTIL: that day for all-day events; the end of that local day (in UTC) otherwise.
    if (ev.until) rrule += `;UNTIL=${ev.allDay ? ev.until.replace(/-/g, '') : new Date(`${ev.until}T23:59:59`).toISOString().replace(/[-:]|\.\d+/g, '')}`;
  }
  return {
    summary: ev.title,
    location: ev.location || '',
    description: ev.notes || '',
    start: when(ev.start), end: when(ev.end),
    ...(withRepeat ? { recurrence: rrule ? [rrule] : [] } : {}),
    transparency: ev.free ? 'transparent' : 'opaque',
    attendees: ev.invitees.map((email) => ({ email })),
    reminders: ev.alert === 'default' ? { useDefault: true }
      : { useDefault: false, overrides: ev.alerts.slice(0, 2).map((minutes) => ({ method: 'popup', minutes })) },
  };
}
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

// Add an event to the primary calendar. With invitees, Google emails them the
// invitation (as Apple Calendar does).
function addEvent(creds, ev) {
  const body = eventBody(ev, true);
  for (const k of ['start', 'end']) for (const f of ['date', 'dateTime']) if (body[k][f] === null) delete body[k][f];
  if (!body.recurrence.length) delete body.recurrence;
  if (!body.attendees.length) delete body.attendees;
  const q = ev.invitees.length ? '?sendUpdates=all' : '';
  return call(creds, `${EVENTS}${q}`, { method: 'POST', body });
}

// One event, for the Edit event window: the fields the form shows, and
// whether you can change it (only events you organise).
async function getEvent(creds, id) {
  const e = await get(creds, `${EVENTS}/${encodeURIComponent(id)}`);
  const allDay = !!e.start?.date;
  const local = (x) => { const d = new Date(x); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
  return {
    title: e.summary || '', location: e.location || '', notes: e.description || '',
    allDay,
    start: allDay ? `${e.start.date}T00:00` : local(e.start.dateTime),
    end: allDay ? `${e.end.date}T00:00` : local(e.end.dateTime),
    free: e.transparency === 'transparent',
    alerts: e.reminders?.useDefault !== false ? 'default' : (e.reminders.overrides || []).filter((r) => r.method === 'popup').map((r) => r.minutes),
    occurrence: !!e.recurringEventId,
    invited: e.organizer ? !e.organizer.self : false,
    invitees: (e.attendees || []).filter((a) => !a.self && !a.resource).map((a) => a.email),
  };
}

// Save the Edit event window (an occurrence keeps its series' repeat). Invitees
// get the update by email.
function updateEvent(creds, id, ev, occurrence) {
  const q = ev.invitees.length ? '?sendUpdates=all' : '';
  return call(creds, `${EVENTS}/${encodeURIComponent(id)}${q}`, { method: 'PATCH', body: eventBody(ev, !occurrence) });
}

// Contacts' birthdays, cached for an hour (they rarely change).
let bdCache = null; // { at, for, list: [{ name, month, day, year, url }] }
async function getBirthdays(creds) {
  if (bdCache && bdCache.for === creds.refreshToken && Date.now() - bdCache.at < 3600e3) return bdCache.list;
  const list = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({ personFields: 'names,birthdays', pageSize: '1000' });
    if (pageToken) q.set('pageToken', pageToken);
    const j = await get(creds, `https://people.googleapis.com/v1/people/me/connections?${q}`);
    for (const p of j.connections || []) {
      const d = p.birthdays?.find((b) => b.date?.month && b.date?.day)?.date;
      if (!d) continue;
      list.push({
        name: p.names?.[0]?.displayName || 'Contact',
        month: d.month, day: d.day, year: d.year || null,
        url: `https://contacts.google.com/person/${p.resourceName.split('/')[1]}`,
      });
    }
    pageToken = j.nextPageToken;
  } while (pageToken);
  bdCache = { at: Date.now(), for: creds.refreshToken, list };
  return list;
}

// Birthday events falling between two Dates, with the age when the year is known.
function birthdaysBetween(list, from, to) {
  const out = [];
  for (let y = from.getFullYear(); y <= to.getFullYear(); y++) {
    for (const b of list) {
      // 29 February in a non-leap year: shown on 28 February.
      const day = b.month === 2 && b.day === 29 && new Date(y, 1, 29).getMonth() !== 1 ? 28 : b.day;
      const date = new Date(y, b.month - 1, day);
      if (date < new Date(from.getFullYear(), from.getMonth(), from.getDate()) || date >= to) continue;
      const iso = `${y}-${String(b.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      out.push({
        id: `bd-${b.url}-${y}`, source: 'birthday', allDay: true,
        title: b.name, age: b.year ? y - b.year : null,
        start: `${iso}T00:00:00`, end: `${iso}T23:59:59`, url: b.url,
      });
    }
  }
  return out;
}

function forget() { access = null; bdCache = null; }

module.exports = { signIn, getEvents, addEvent, getEvent, updateEvent, getBirthdays, birthdaysBetween, forget, SCOPES };
