# Reads the default calendar of the classic Outlook desktop app through its
# COM object model and prints JSON to stdout. Nothing is written to disk.
#   list: -From 2026-12-01 -To 2027-01-15   -> {"ok":true,"events":[...]}
#   open: -Open <EntryID> [-Start <ISO>]     -> shows the item in Outlook
#   add:  -Add <base64 of UTF-8 JSON {title,location,notes,allDay,start,end,repeat,
#         interval,until,invitees,free,alert}> -> saves a new appointment in the
#         default calendar (with invitees: sends the meeting request), {"ok":true}
# On failure prints {"ok":false,"code":"...","message":"..."}.
param([string]$From, [string]$To, [string]$Open, [string]$Start, [string]$Add)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

function Fail($code, $message) {
  @{ ok = $false; code = $code; message = $message } | ConvertTo-Json -Compress
  exit 0
}

# Classic Outlook registers the Outlook.Application COM class; the new Outlook doesn't.
if (-not (Test-Path 'Registry::HKEY_CLASSES_ROOT\Outlook.Application\CLSID')) {
  if (Get-AppxPackage -Name 'Microsoft.OutlookForWindows' -ErrorAction SilentlyContinue) {
    Fail 'new-outlook' 'Only the new Outlook is installed. It has no COM access; install or switch back to classic Outlook.'
  }
  Fail 'no-outlook' 'Classic Outlook is not installed on this PC.'
}

try {
  # Use the running Outlook, or start it in the background.
  try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') }
  catch { $ol = New-Object -ComObject Outlook.Application }
  $ns = $ol.GetNamespace('MAPI')
} catch {
  $newOn = (Get-ItemProperty 'HKCU:\Software\Microsoft\Office\16.0\Outlook\Preferences' -Name UseNewOutlook -ErrorAction SilentlyContinue).UseNewOutlook -eq 1
  if ($newOn) { Fail 'new-outlook' 'Outlook is switched to the new Outlook, which has no COM access. Turn off "New Outlook" in classic Outlook.' }
  Fail 'com' "Couldn't start Outlook: $($_.Exception.Message)"
}

try {
  $cal = $ns.GetDefaultFolder(9) # olFolderCalendar

  if ($Add) {
    # Base64 keeps quotes and accents intact on the command line.
    $e = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Add)) | ConvertFrom-Json
    $a = $ol.CreateItem(1) # olAppointmentItem, saved in the default calendar
    $a.Subject = [string]$e.title
    $a.Location = [string]$e.location
    if ($e.notes) { $a.Body = [string]$e.notes }
    $a.AllDayEvent = [bool]$e.allDay
    $s = [datetime]::Parse($e.start)
    $a.Start = $s # (setting Start moves End too, so End comes second)
    $a.End = [datetime]::Parse($e.end)
    $a.BusyStatus = $(if ($e.free) { 0 } else { 2 }) # olFree / olBusy
    # One reminder: 'default' keeps Outlook's own setting.
    if ($e.alert -eq 'none') { $a.ReminderSet = $false }
    elseif ($e.alert -ne 'default') { $a.ReminderSet = $true; $a.ReminderMinutesBeforeStart = [int]$e.alert }

    if ($e.repeat) {
      $p = $a.GetRecurrencePattern()
      switch ($e.repeat) {
        'daily'   { $p.RecurrenceType = 0 }
        'weekly'  { $p.RecurrenceType = 1; $p.DayOfWeekMask = [int][math]::Pow(2, [int]$s.DayOfWeek) }
        'monthly' { $p.RecurrenceType = 2; $p.DayOfMonth = $s.Day }
        'yearly'  { $p.RecurrenceType = 5; $p.MonthOfYear = $s.Month; $p.DayOfMonth = $s.Day }
      }
      if ($e.repeat -eq 'weekly' -and [int]$e.interval -gt 1) { $p.Interval = [int]$e.interval }
      if ($e.until) { $p.PatternEndDate = [datetime]::Parse($e.until) } else { $p.NoEndDate = $true }
    }

    if ($e.invitees -and @($e.invitees).Count -gt 0) {
      $a.MeetingStatus = 1 # olMeeting
      foreach ($m in $e.invitees) { $r = $a.Recipients.Add([string]$m); $r.Type = 1 } # olRequired
      [void]$a.Recipients.ResolveAll()
      $a.Send() # saves it in the calendar and emails the invitations
    } else {
      $a.Save()
    }
    @{ ok = $true } | ConvertTo-Json -Compress
    exit 0
  }

  if ($Open) {
    $item = $ns.GetItemFromID($Open, $cal.StoreID)
    # A recurring event: open the occurrence that was clicked, not the series.
    if ($Start -and $item.IsRecurring) {
      try { $item = $item.GetRecurrencePattern().GetOccurrence([datetime]::Parse($Start)) } catch {}
    }
    $item.Display()
    @{ ok = $true } | ConvertTo-Json -Compress
    exit 0
  }

  $f = [datetime]::Parse($From); $t = [datetime]::Parse($To)
  # Order matters (Microsoft docs): Sort by Start, then IncludeRecurrences, then Restrict.
  $items = $cal.Items
  $items.Sort('[Start]')
  $items.IncludeRecurrences = $true
  # Jet dates use the PC's short date format, without seconds.
  $fmt = 'g'
  $filter = "[Start] < '" + $t.ToString($fmt) + "' AND [End] > '" + $f.ToString($fmt) + "'"
  $found = $items.Restrict($filter)

  $events = New-Object System.Collections.ArrayList
  # Count isn't reliable with recurrences: walk with GetFirst/GetNext.
  $a = $found.GetFirst()
  while ($a -ne $null -and $events.Count -lt 2000) {
    if ($a.Start -ge $t) { break } # past the range (some recurrences slip through)
    [void]$events.Add(@{
      id       = $a.EntryID
      title    = $a.Subject
      start    = $a.Start.ToString('yyyy-MM-ddTHH:mm:ss')
      end      = $a.End.ToString('yyyy-MM-ddTHH:mm:ss')
      allDay   = [bool]$a.AllDayEvent
      location = $a.Location
      recurring = [bool]$a.IsRecurring
    })
    $a = $found.GetNext()
  }
  @{ ok = $true; events = $events } | ConvertTo-Json -Compress -Depth 4
} catch {
  # Programmatic-access prompt answered "Deny", or blocked by policy.
  $m = $_.Exception.Message
  if ($m -match 'denied|refused|0x80004004|E_ABORT') { Fail 'denied' 'Outlook blocked access. Allow it in Outlook (File > Options > Trust Center > Programmatic Access) and retry.' }
  Fail 'com' "Outlook error: $m"
}
