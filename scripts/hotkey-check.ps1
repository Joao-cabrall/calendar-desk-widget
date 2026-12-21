# Shortcut check: presses the widget's shortcut in quick bursts (as a person
# would by accident), then checks there's exactly one widget window on screen
# and that it ended up where the number of presses says (an odd number of
# presses moves it, an even number brings it back). Old versions left extra
# windows behind.
#   powershell -File scripts\hotkey-check.ps1            (Calendar, Ctrl+Alt+C)
#   powershell -File scripts\hotkey-check.ps1 -Title 'Notion Desk Widget' -Key N
param([string]$Title = 'Calendar Desk Widget', [string]$Key = 'C')
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class HK {
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static int Count(string t) { int c = 0; EnumWindows((h, l) => { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (IsWindowVisible(h) && s.ToString() == t) c++; return true; }, IntPtr.Zero); return c; }
  public static void Press(byte key) { keybd_event(0x11,0,0,UIntPtr.Zero); keybd_event(0x12,0,0,UIntPtr.Zero); keybd_event(key,0,0,UIntPtr.Zero); keybd_event(key,0,2,UIntPtr.Zero); keybd_event(0x12,0,2,UIntPtr.Zero); keybd_event(0x11,0,2,UIntPtr.Zero); }
}
'@
$vk = [byte][char]$Key.ToUpper()
$settings = Join-Path $env:APPDATA "$Title\settings.json"
$place = { (Get-Content $settings -Raw | ConvertFrom-Json).place }
$failed = 0
foreach ($gaps in @(@(), @(150), @(80, 80), @(60, 120, 60), @(100, 100, 100, 100), @(40, 40, 40))) {
  $before = & $place
  foreach ($g in $gaps) { [HK]::Press($vk); Start-Sleep -Milliseconds $g }
  [HK]::Press($vk)
  Start-Sleep -Seconds 4
  $presses = $gaps.Count + 1
  $after = & $place
  $want = if ($presses % 2 -eq 1) { if ($before -eq 'front') { 'desktop' } else { 'front' } } else { $before }
  $n = [HK]::Count($Title)
  $ok = ($n -eq 1) -and ($after -eq $want)
  if (-not $ok) { $failed++ }
  Write-Output ("{0}  {1} presses: {2} window(s), {3} -> {4} (expected {5})" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $presses, $n, $before, $after, $want)
}
# Leave it on the desktop.
if ((& $place) -eq 'front') { [HK]::Press($vk); Start-Sleep -Seconds 3 }
if ($failed) { Write-Output "$failed burst(s) failed"; exit 1 } else { Write-Output 'Shortcut: all bursts passed' }
