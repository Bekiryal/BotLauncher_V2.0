$ErrorActionPreference = 'SilentlyContinue'
$instanceDir = Join-Path $env:LOCALAPPDATA 'BotLauncher\instances'
$instances = @()

if (Test-Path -LiteralPath $instanceDir) {
  foreach ($file in Get-ChildItem -LiteralPath $instanceDir -Filter 'launcher-*.json' -File) {
    try {
      $instance = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
      $process = Get-Process -Id ([int]$instance.pid) -ErrorAction Stop
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:$([int]$instance.port)/api/health" -TimeoutSec 2
      if ($health.app -eq 'bot-launcher') {
        Invoke-RestMethod -Uri "http://127.0.0.1:$([int]$instance.port)/api/shutdown" -Method Post -TimeoutSec 2 | Out-Null
        $instances += [pscustomobject]@{ Pid = [int]$instance.pid; File = $file.FullName }
      } else {
        Remove-Item -LiteralPath $file.FullName -Force
      }
    } catch {
      Remove-Item -LiteralPath $file.FullName -Force
    }
  }
}

$deadline = [DateTime]::UtcNow.AddSeconds(5)
do {
  $remaining = @()
  foreach ($instance in $instances) {
    if (Get-Process -Id $instance.Pid -ErrorAction SilentlyContinue) {
      $remaining += $instance
    } else {
      Remove-Item -LiteralPath $instance.File -Force
    }
  }
  if ($remaining.Count -eq 0) { break }
  Start-Sleep -Milliseconds 200
} while ([DateTime]::UtcNow -lt $deadline)

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class BotLauncherWindowCloser {
  private delegate bool EnumWindowsProc(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int maxCount);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

  public static void CloseLauncherWindows() {
    EnumWindows((window, parameter) => {
      if (!IsWindowVisible(window)) return true;
      var title = new StringBuilder(512);
      GetWindowText(window, title, title.Capacity);
      if (title.ToString().StartsWith("Bot Launcher", StringComparison.OrdinalIgnoreCase)) {
        PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);
      }
      return true;
    }, IntPtr.Zero);
  }
}
'@

[BotLauncherWindowCloser]::CloseLauncherWindows()
