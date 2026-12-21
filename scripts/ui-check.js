// UI regression checks for the problems found so far. Read-only: it opens
// windows and looks, but never adds or changes events.
//
//   npx electron . --remote-debugging-port=9333     (the dev widget, running)
//   node scripts/ui-check.js [screenshot folder]
//
// Then, for the shortcut: powershell -File scripts/hotkey-check.ps1
const fs = require('fs');
const path = require('path');
const PORT = 9333;
const shots = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- CDP ----------

async function page(file, timeout = 10000) {
  for (const t0 = Date.now(); Date.now() - t0 < timeout; await sleep(300)) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    // Several matches while a window is being replaced: use one that answers.
    for (const p of list.filter((x) => x.type === 'page' && x.url.endsWith(file))) {
      try {
        const c = await connect(p.webSocketDebuggerUrl);
        await c.eval(`while (document.readyState !== 'complete' || !document.body) await new Promise((r) => setTimeout(r, 100)); return document.visibilityState;`);
        await sleep(300); // its script asks main for what to show
        return c;
      } catch { /* closing: try the next */ }
    }
  }
  throw new Error(`${file} didn't open`);
}
// Close a small window and wait until it's gone, so the next check doesn't
// connect to it while it closes.
async function shut(p, file) {
  await p.eval(`window.close(); return 1;`).catch(() => {});
  p.close();
  for (let i = 0; i < 30; i++) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    if (!list.some((x) => x.type === 'page' && x.url.endsWith(file))) return;
    await sleep(200);
  }
}
async function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); wait.get(j.id)?.ok(j); };
  ws.onclose = () => { for (const w of wait.values()) w.ko(new Error('window closed')); };
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; setTimeout(() => ko(new Error('no answer')), 5000); });
  // Every call gives up after 20 s, so a stuck window fails the check instead of hanging.
  const call = (method, params = {}) => new Promise((ok, ko) => {
    const i = ++id; const t = setTimeout(() => ko(new Error(`${method}: no answer in 20 s`)), 20000);
    wait.set(i, { ok: (j) => { clearTimeout(t); ok(j); }, ko: (e) => { clearTimeout(t); ko(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return {
    async eval(expr) {
      const r = await call('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'script error');
      return r.result.result.value;
    },
    async shot(name) {
      if (!shots) return;
      const r = await call('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    },
    close: () => ws.close(),
  };
}

// ---------- Checks ----------

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

(async () => {
  const w = await page('index.html');
  await w.eval(`for (let i = 0; i < 40 && !data.updated; i++) await new Promise((r) => setTimeout(r, 500)); return 1;`);

  // store.js once lost its require line: settings fell back to defaults and Google showed "Connect".
  const st = await w.eval(`return { cals: !!view.calendars, errors: Object.keys(data.errors), n: data.events.length,
    by: data.events.reduce((m, e) => (m[e.source] = (m[e.source] || 0) + 1, m), {}) };`);
  check('settings and calendars load', st.cals && st.n > 0, `${st.n} events`);
  const head = await w.eval(`const t = document.getElementById('today'); return { h: t.getBoundingClientRect().height, text: t.textContent };`);
  check('date under the title on one line', head.h < 22, `${head.text}: ${Math.round(head.h)}px`);
  check('no calendar errors (Outlook, Google)', st.errors.length === 0, st.errors.join(', '));
  for (const s of ['work', 'personal', 'birthday', 'holiday']) check(`${s} events shown`, (st.by[s] || 0) > 0, `${st.by[s] || 0}`);

  // Foggy text: outside see-through mode no text shadow; see-through picks dark/white text.
  const look = await w.eval(`const c = getComputedStyle(document.querySelector('.card'));
    return { cls: document.body.className, shadow: c.textShadow, alpha: getComputedStyle(document.documentElement).getPropertyValue('--alpha') };`);
  check('text is crisp (no glow; see-through picks dark or white text)', look.cls.includes('outline') ? /on-(light|dark)/.test(look.cls) : look.shadow === 'none', `${look.cls}, shadow ${look.shadow}`);

  // Month grid used to collapse to dashes, e.g. with an empty day picked.
  const m = await w.eval(`document.querySelector('.seg button[data-tab=month], .seg button:last-child').click();
    await new Promise((r) => setTimeout(r, 400));
    const cells = [...document.querySelectorAll('.cell')];
    const empty = cells.find((c) => !c.classList.contains('out') && c.evs && c.evs.length === 0);
    empty?.click(); await new Promise((r) => setTimeout(r, 400));
    const all = [...document.querySelectorAll('.cell')];
    return { bars: document.querySelectorAll('.evs.bars').length, named: [...document.querySelectorAll('.evs .chip')].filter((c) => c.textContent.trim()).length,
      rowH: Math.min(...all.slice(0, 35).map((c) => c.clientHeight)), cellsWithEvents: all.filter((c) => c.evs?.length).length,
      cellsMissingChips: all.filter((c) => c.evs?.length && !c.querySelector('.evs .chip')).length, pickedEmpty: !!empty };`);
  check('month grid shows event names (no dashes)', m.bars === 0 && m.named > 0, `${m.named} named chips`);
  check('every day with events shows at least one chip', m.cellsMissingChips === 0, `${m.cellsMissingChips} missing`);
  check('rows keep room for a chip with an empty day picked', m.rowH >= 30, `min row ${m.rowH}px, empty day picked ${m.pickedEmpty}`);
  await w.shot('widget-month');
  await w.eval(`document.querySelector('.seg button:first-child').click(); return 1;`);
  await sleep(300);
  await w.shot('widget-agenda');

  // New event window: pt-PT dates, defaults, Title/Location hairline, validation, all-day.
  await w.eval(`window.api.openNewEvent(''); return 1;`);
  const ev = await page('event.html');
  await sleep(1200);
  const n = await ev.eval(`const $ = (id) => document.getElementById(id);
    // Borders that were invisible: rows need a visible hairline, groups a fill unlike the page.
    const row2 = getComputedStyle($('ed').closest('.line'));
    const alpha = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 1; const p = m[1].split(/[ ,/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; };
    const groupBg = getComputedStyle($('title').parentElement).backgroundColor, pageBg = getComputedStyle(document.body).backgroundColor;
    const r = { lang: navigator.language, title: document.title, open: $('open').hidden, sd: $('sd').value, st: $('st').value, et: $('et').value,
      hairline: parseFloat(row2.borderTopWidth) > 0 && alpha(row2.borderTopColor) >= .1, line: row2.borderTopWidth + ' ' + row2.borderTopColor,
      groups: groupBg !== pageBg, bgs: groupBg + ' on ' + pageBg, cals: document.querySelectorAll('#cals button').length,
      clipped: [...document.querySelectorAll('.line')].filter((l) => l.offsetParent && l.scrollWidth > l.clientWidth + 1).map((l) => l.textContent.trim().split(/\s+/)[0]) };
    $('allday').click(); r.timesHidden = $('st').hidden; $('allday').click(); r.timesBack = !$('st').hidden;
    return r;`);
  check('New event: dates in pt-PT', n.lang === 'pt-PT', n.lang);
  check('New event: starts in an hour, one hour long', /^\d{2}:00$/.test(n.st) && n.et > n.st, `${n.st}-${n.et}`);
  check('New event: no Open button', n.open === true);
  check('New event: visible hairlines between rows', n.hairline, n.line);
  check('New event: groups stand out from the page', n.groups, n.bgs);
  check('New event: no row cut off', n.clipped.length === 0, n.clipped.join(', '));
  check('New event: All-day hides and shows the times', n.timesHidden && n.timesBack);
  check('New event: Work and Personal offered', n.cals === 2, `${n.cals}`);
  await ev.shot('new-event');
  const bad = await ev.eval(`const $ = (id) => document.getElementById(id);
    $('et').value = '00:00'; $('ed').value = $('sd').value; $('title').value = '';
    // main refuses before saving anything: the end is before the start
    const res = await window.api.addEvent({ calendar: 'work', title: 'x', startDate: $('sd').value, startTime: '10:00', endDate: $('sd').value, endTime: '09:00' });
    return res.message || '';`);
  check('New event: refuses an end before the start', /end after it starts/.test(bad), bad);
  await shut(ev, 'event.html');

  // Edit event: loads the clicked event, Open button at the top, in view.
  const key = await w.eval(`const e = data.events.find((x) => x.source === 'work') ; if (!e) return null; window.api.openEditEvent(e.key); return e.title;`);
  if (key != null) {
    const ed = await page('event.html');
    await ed.eval(`for (let i = 0; i < 40 && !document.getElementById('title')?.value; i++) await new Promise((r) => setTimeout(r, 300)); return 1;`);
    const e = await ed.eval(`const $ = (id) => document.getElementById(id); const b = $('open').getBoundingClientRect();
      return { title: $('title').value, heading: document.title, save: $('add').textContent, open: !$('open').hidden, inView: b.bottom <= innerHeight && b.top >= 0, msg: $('msg').textContent };`);
    check('Edit event: loads the clicked event', e.title === key, e.msg);
    check('Edit event: Save and Open in … at the top, visible', e.heading === 'Edit event' && e.save === 'Save' && e.open && e.inView);
    await ed.shot('edit-event');
    await shut(ed, 'event.html');
  } else check('Edit event: a work event to open', false, 'none this month');

  // Calendars and colours: fits without scrolling, four calendars.
  await w.eval(`window.api.openSettings(); return 1;`);
  const se = await page('settings.html');
  await sleep(800);
  const s = await se.eval(`return { rows: document.querySelectorAll('.cal').length, fits: document.documentElement.scrollHeight <= innerHeight + 1, h: innerHeight, need: document.documentElement.scrollHeight };`);
  check('Calendars and colours: four calendars', s.rows === 4, `${s.rows}`);
  check('Calendars and colours: fits the window', s.fits, `${s.need}/${s.h}px`);
  await se.shot('settings');
  await shut(se, 'settings.html');

  // Over apps it's blurred; back on the desktop, the saved look again.
  // (A second launch brings it over apps, like the tray icon.)
  const desk = await w.eval(`return document.body.className + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--alpha');`);
  w.close();
  require('child_process').spawn(require('electron'), ['.'], { cwd: path.join(__dirname, '..'), detached: true, stdio: 'ignore' }).unref();
  await sleep(4000);
  let f = await page('index.html');
  const front = await f.eval(`return document.body.className;`);
  check('over apps: blurred', front.startsWith('acrylic'), front);
  await f.eval(`window.api.toDesktop(); return 1;`);
  f.close();
  await sleep(4000);
  f = await page('index.html');
  const back = await f.eval(`return document.body.className + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--alpha');`);
  check('back on the desktop: your own look again', back === desk, `${back} (was ${desk})`);
  f.close();

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.message); process.exit(2); });
