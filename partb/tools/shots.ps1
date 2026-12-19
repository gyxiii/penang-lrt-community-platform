$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$out = "C:\Users\gyixu\Documents\deepseek-harness\default-workspace\penang-lrt\partb\shots"
$base = "http://127.0.0.1:8100"
New-Item -ItemType Directory -Force -Path $out | Out-Null

$shots = @(
  @{ name = "home";          url = "index.html"; w = 1440; h = 2600 },
  @{ name = "announcements"; url = "announcements.html"; w = 1440; h = 2200 },
  @{ name = "detail";        url = "announcement-detail.html?id=MC-DEMO-003"; w = 1440; h = 1900 },
  @{ name = "map";           url = "map.html?notice=MC-DEMO-002"; w = 1440; h = 1600 },
  @{ name = "feedback";      url = "feedback.html"; w = 1440; h = 2000 },
  @{ name = "tracking";      url = "tracking.html?reference=MC-FB-DEMO-003"; w = 1440; h = 2400 },
  @{ name = "login";         url = "login.html?next=/admin.html"; w = 1440; h = 1200 }
)

$i = 0
foreach ($s in $shots) {
  $i++
  $prof = Join-Path $out ("p" + $i)
  $file = Join-Path $out ($s.name + ".png")
  & $chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars `
      --user-data-dir="$prof" --force-device-scale-factor=1 `
      --window-size="$($s.w),$($s.h)" --virtual-time-budget=6000 `
      --run-all-compositor-stages-before-draw --screenshot="$file" "$base/$($s.url)" 2>$null | Out-Null
  if (Test-Path $file) { Write-Output ("{0,-14} {1} bytes" -f $s.name, (Get-Item $file).Length) } else { Write-Output ("{0,-14} FAILED" -f $s.name) }
}
