$targets = @("ScholarPulse_Mobile_App", "ScholarPulse_手机应用提交包")
$files = @(
  "apps/api/config.py",
  "apps/api/database.py",
  "apps/api/gateway.py",
  "apps/api/intelligence.py",
  "apps/api/routes.py",
  "apps/api/schemas.py",
  "apps/web/src/app/agent/page.tsx",
  "apps/web/src/app/autopilot/page.tsx",
  "apps/web/src/app/page.tsx",
  "apps/web/src/app/session/[id]/page.tsx",
  "apps/web/src/app/timetable/page.tsx",
  "apps/web/src/components/app-shell.tsx",
  "apps/web/src/components/college-portal-modal.tsx",
  "apps/web/src/components/katex-markdown.tsx",
  "apps/web/src/components/model-settings-form.tsx",
  "apps/web/src/data/chinese-universities.ts",
  "apps/web/src/lib/api.ts",
  "apps/web/src/lib/math-normalize.ts",
  "apps/web/src/lib/sse.ts",
  "apps/web/src/lib/types.ts",
  "apps/web/src/providers/global-recorder-provider.tsx",
  "packages/shared/contracts.ts"
)

foreach ($target in $targets) {
  foreach ($f in $files) {
    $src = $f
    $dst = Join-Path $target $f
    $parent = Split-Path $dst -Parent
    if (!(Test-Path $parent)) {
      New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item $src $dst -Force
    Write-Host "Copied $src -> $dst"
  }
}
Write-Host "All files synced successfully."
