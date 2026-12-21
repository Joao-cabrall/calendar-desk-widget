# Calendar Desk Widget

A small desktop widget for Windows 11 that shows your work calendar (classic Outlook), your personal Google Calendar, your contacts' birthdays and Portugal's public holidays together, like the iOS Calendar app. It's the twin of **Notion Desk Widget**: same look, same tray, shortcut and desktop behaviour.

- **Work** comes from the classic Outlook desktop app already signed in on this PC. No Microsoft Graph, no app registration and no admin consent, so your organisation doesn't have to approve anything. Work events stay on this PC: they're kept in memory only, never written to disk or sent anywhere.
- **Personal** comes from your Google Calendar (primary calendar).
- **Birthdays** 🎂 come from your Google Contacts, with the age when the birth year is known.
- **Holidays** are Portugal's national public holidays, worked out by the widget itself (no account needed).

You can add events with **+** and edit them by clicking them: work events in Outlook, personal ones in your Google Calendar. The widget never deletes events.

## Install

1. Download `Calendar-Desk-Widget-Setup-<version>.exe` from the repository's **Releases** page and run it.
2. The installer isn't code-signed, so Windows SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.
3. Choose a folder (or keep the default) and finish.

The widget appears at the top-right of the screen with your Outlook events. It has no taskbar button: use its calendar icon in the system tray (Show / Minimize / Refresh / Quit). If you don't see the icon, click the **^** arrow next to the clock; you can drag the icon onto the taskbar to keep it visible.

To add your personal calendar and birthdays, set up Google once (below).

## Connect your Google account (once, about 10 minutes)

Google needs an "OAuth client" that belongs to you. You create it in your own free Google Cloud project, signed in with your **Gmail** account (not your work account).

1. **Create a project.** Open <https://console.cloud.google.com/> and sign in with your Gmail account. Click the project picker at the top → **New project** → name it `Calendar Desk Widget` → **Create**. Make sure it's selected in the picker.
2. **Turn on the two APIs.** Go to **APIs & Services → Library**. Search for **Google Calendar API** → **Enable**. Go back, search for **People API** → **Enable**.
3. **Set up the consent screen.** Go to **APIs & Services → OAuth consent screen** (also called **Google Auth Platform**) → **Get started**.
   - App name: `Calendar Desk Widget`. User support email: your Gmail address. **Next**.
   - Audience: **External**. **Next**.
   - Contact email: your Gmail address. **Next**, tick the agreement, **Continue**, **Create**.
4. **Add the scopes.** In **Data Access**, click **Add or remove scopes**. Paste these three into **Manually add scopes**, click **Add to table**, check that exactly these three are ticked, then **Update** and **Save**:
   - `https://www.googleapis.com/auth/calendar.events.readonly` (see the events of your calendars)
   - `https://www.googleapis.com/auth/calendar.events.owned` (add events to your own calendars; the widget only adds)
   - `https://www.googleapis.com/auth/contacts.readonly` (see your contacts, used only for birthdays)
5. **Publish it, so you don't have to sign in again every week.** Google only allows this once the app has a homepage and a privacy policy link. In **Branding**, fill in **Application home page** and **Application privacy policy link** (public pages you control, for example on GitHub Pages; this project's are at <https://joao-cabrall.github.io/calendar-desk-widget-site/>), add their domain under **Authorized domains**, and **Save**. Then in **Audience**, click **Publish app** → **Confirm**. The status becomes **In production**.
   - Why: while an app is in **Testing**, Google makes its sign-ins expire after **7 days**. Once it's **In production**, the sign-in keeps working.
   - You don't need to send the app to Google for verification: it's only for you (unverified apps may have up to 100 users). The only difference is a warning screen when you sign in (step 7).
6. **Create the client.** Go to **Clients** (or **APIs & Services → Credentials**) → **Create client** → Application type **Desktop app** → name `Calendar Desk Widget` → **Create**. Copy the **Client ID** and the **Client secret** shown. If you download the JSON file, keep it outside this repository; don't commit it.
7. **Connect the widget.** In the widget click **⋯ → Connect Google account…** (or **Connect** on the banner). Paste the Client ID and Client secret and click **Sign in with Google**. Your browser opens:
   - Choose your Gmail account.
   - "Google hasn't verified this app": click **Advanced → Go to Calendar Desk Widget (unsafe)**. It's your own app, so this is expected.
   - Allow the three permissions and click **Continue**.
   - The tab says "connected"; close it. Your events and birthdays appear in the widget.

If you connected while the app was still in **Testing**, connect once more after publishing it (**⋯ → Change Google account…**), so the widget gets a sign-in that doesn't expire. If you connected before version 1.2 (which added "create events"), connect once more too; until then, adding a personal event asks you to.

The Client secret and Google's refresh token are stored encrypted for your Windows user only (Electron safeStorage / Windows DPAPI), in `%APPDATA%\Calendar Desk Widget\google.bin`. They are never saved as plain text and never leave the main process of the app. To disconnect completely, remove **Calendar Desk Widget** at <https://myaccount.google.com/permissions> and delete that file.

## Outlook (work)

The widget reads the **default calendar of the classic Outlook app** through Outlook's COM object model, with a small PowerShell script (`src/outlook.ps1`). Outlook must be installed and signed in to your work account. If Outlook isn't open, Windows starts it in the background for each refresh.

If the Work banner shows a message:

- **"Classic Outlook is not installed"** or **"the new Outlook has no COM access"**: the new Outlook (the free app in Windows) can't be read by other apps. Install classic Outlook (Microsoft 365 apps), or turn off the **New Outlook** switch at the top-right of classic Outlook.
- **"Outlook didn't answer"**: Outlook may be showing an "A program is trying to access…" prompt. Click **Allow**, then **Retry**. The widget only reads fields that normally don't trigger the prompt (subject, times, location).
- **"Outlook blocked access"**: programmatic access is blocked on this PC (antivirus or a policy). Check **File → Options → Trust Center → Trust Center Settings → Programmatic Access**.

## Getting it back

- **On the desktop** (⤓ in the header): it sits on the wallpaper, behind your apps. Minimise your apps or press **Win+D** (or swipe down with three fingers) and it's there. Show desktop never minimises it.
- **Over your apps:** click the tray icon (or tray icon → **Show**). It stays on top of every app until you press ⤓.
- **Ctrl+Alt+C** switches between the two: over your apps ↔ on the desktop. It also brings the widget back after **Minimize**. To use other keys: **⋯ → Keyboard shortcut…**, press the keys, then **Save**. (The Notion widget uses Ctrl+Alt+N, so the two don't clash.)
- **Minimize** (⋯ menu or tray menu) hides it until you click the tray icon. **Alt+F4** hides it too. **Quit** closes it.
- **After Quit:** open **Start**, type **Calendar Desk Widget** and press Enter. With **⋯ → Start with Windows** on, it also starts by itself when you sign in.

## Using it

- **Agenda · Month** switch the view. The widget remembers the last one.
  - **Agenda:** the next 14 days, grouped **Today**, **Tomorrow**, then weekday and date. Birthdays 🎂 and all-day events come first in each day. Times are 24-hour, dates are Portuguese (Portugal).
  - **Month:** a month grid starting on Monday. **‹ ›** change the month; click the month name to go back to today. Today is in red. Each day shows its events as chips with their names, in their calendar's colour: as many as fit (a taller widget fits more), with **+n** next to the day number for the rest. Click a day to list its events under the grid; the grid keeps its size.
- **All · Work · Personal** filter the calendars. Birthdays show with **All** and **Personal**, holidays with all three. The widget remembers your choice. The pills hide when only work or only personal calendars are switched on.
- **+** adds an event in a sheet like Apple Calendar's (also **⋯ → New event…**):
  - **Title**, **Starts** / **Ends**, **All-day**, **Repeat** (every day, week, 2 weeks, month or year, with an optional **End repeat** date), **Location**.
  - **Invitees:** email addresses separated by commas. When you click **Add**, the invitations are emailed from Outlook (work) or Google (personal).
  - **Calendar** (**Work** or **Personal**), **Show as** (Busy or Free; all-day events start as Free), **Alert** (the calendar's default, none, or from "at time of event" to "1 week before"). Personal events can have a **second alert**; Outlook appointments have only one reminder.
  - **Notes** and **URL** (the URL is added under the notes; neither Outlook nor Google has a separate URL field). There's no Travel Time: neither Outlook nor Google supports it.
  - It starts on the day you picked in the month grid (else today), at the next full hour, one hour long; moving the start moves the end with it. **Add** saves it straight into Outlook or your Google Calendar, and it appears in the widget.
- **⋯ → Calendars and colours…** opens a window with a tick box for each calendar (**Work**, **Personal**, **Birthdays**, **Holidays**) and its colour: nine pastel colours or any other with the rainbow circle. Changes apply straight away; a calendar that's switched off isn't read at all.
- Default colours, pastel like Apple Calendar: **blue** Work, **green** Personal, **orange** Birthdays, **purple** Holidays. Events show as tinted cards with a coloured bar.
- Click a work or personal event to edit it, in the same window as **+** (**Edit event**, **Save**). It shows what's in Outlook or Google, and **Save** writes your changes back.
  - **Open in Outlook** / **Open in Google Calendar** at the top opens it there instead (a recurring meeting opens that occurrence). That's also where you delete events.
  - A repeating event: the changes apply to the occurrence you clicked only. To change the whole series, open it in Outlook or Google.
  - A meeting someone else invited you to opens read-only: open it in Outlook or Google to reply or propose a new time.
  - A meeting you organise: saving emails the update to the invitees.
- Birthdays open the contact in the browser.
- **↻** refreshes now. The widget also refreshes every 5 minutes and when the PC wakes up. The footer shows **Updated HH:MM**.
- If a calendar can't be read, a red banner says why, with **Retry** for that calendar alone; the other calendars still show. Google rate limits are retried automatically with growing waits.
- Drag the widget by its header. Resize it from its edges; position and size are remembered. It follows the Windows light/dark setting.
- **⋯ → Transparency** sets the look on the desktop. It has four presets: **Low** and **Medium** blur what's behind; **High** and **Transparent** don't blur, so you can see through them. **Custom…** opens a slider (0–100 % opacity) and a **Blur background** switch. Without blur, the border fades out with the opacity, and below 50 % the text switches between dark and white to suit what's behind the widget (like macOS desktop widgets). To tell, the widget looks at a small, low-resolution capture of the screen area behind it every 10 seconds and when it moves; it keeps only one brightness number, and the capture is never saved or sent anywhere. Over your apps the widget is always blurred (like **Low**), so it stays readable over busy windows; the transparency you pick is for the desktop and comes back when the widget returns there. (Picking one while it's over apps shows it until then.)
- **⋯** also has: snap to a corner, new event, calendars and colours, keyboard shortcut, start with Windows, connect/change Google account, refresh, minimize and quit.

## Uninstall

1. Optional: first untick **⋯ → Start with Windows**.
2. Open **Settings → Apps → Installed apps**, find **Calendar Desk Widget**, then **⋯ → Uninstall**.
3. To also remove your saved settings and encrypted Google sign-in, delete this folder:
   `%APPDATA%\Calendar Desk Widget`
4. Optional: remove the app's access at <https://myaccount.google.com/permissions>, and delete the Google Cloud project if you don't need it any more.

## For developers

```powershell
npm install
npm start            # run the widget
npm run icons        # redraw the logo and tray icon (scripts/make-icon.js)
npm run dist         # build the installer into dist\
```

- `src/main.js`: window, tray, menus, shortcut, refresh, IPC. The window, tray, shortcut and desktop-layer code is the same as Notion Desk Widget's.
- `src/win32.js`: puts the widget just above the desktop (Progman/WorkerW) through koffi, again on every foreground change and at 400 ms and 1.5 s. Native calls are never nested.
- `src/outlook.js` + `src/outlook.ps1`: work calendar through Outlook COM (read, open, add).
- `src/google.js`: Google sign-in (loopback redirect + PKCE) and the Calendar / People API calls.
- `src/holidays.js`: Portugal's public holidays (Easter-based ones computed).
- `src/store.js`: settings (calendars on/off and colours too) and the encrypted Google sign-in.
- `src/renderer/`: the widget page and the Connect Google, Calendars and colours, and New event windows. The pages never see tokens, Outlook IDs or links: the widget asks main to open an event by a key, and the New event window sends only the form.
- `site/`: the public homepage and privacy policy Google asks for (published from the separate repo `calendar-desk-widget-site`).

You can test the Outlook script on its own (prints JSON, saves nothing):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File src\outlook.ps1 -From 2026-12-01 -To 2026-12-31
```

If `npm run dist` fails with `!include: could not open file`, the project folder's path is too long for the NSIS compiler. Copy the project to a short folder such as `C:\dev\calendar` and build there.

### Checks before a release

Two scripts check the problems found so far. They look and never add or change events.

```powershell
npx electron . --remote-debugging-port=9333
node scripts\ui-check.js
powershell -File scripts\hotkey-check.ps1
```

- `ui-check.js` checks that every calendar loads (birthdays included) and that the text is crisp. In the Month grid, it checks that event names show with an empty day picked. It checks the New/Edit event and Calendars windows (pt-PT dates, visible hairlines, nothing cut off, the Open button in view), and the blur over apps and your own look back on the desktop. Pass a folder to save screenshots.
- `hotkey-check.ps1` presses Ctrl+Alt+C in quick bursts and checks that exactly one widget is on screen, in the right place. Run it with the PC unlocked: Windows ignores simulated keys on the lock screen.
