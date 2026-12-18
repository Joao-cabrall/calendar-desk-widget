# Reads the default calendar of the classic Outlook desktop app through its
# COM object model and prints JSON to stdout. Nothing is written to disk.
#   list: -From 2026-12-01 -To 2027-01-15   -> {"ok":true,"events":[...]}
#   open: -Open <EntryID> [-Start <ISO>]     -> shows the item in Outlook
# On failure prints {"ok":false,"code":"...","message":"..."}.
param([string]$From, [string]$To, [string]$Open, [string]$Start)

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
