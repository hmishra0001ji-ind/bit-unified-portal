param()
$ErrorActionPreference = "Stop"
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$src = Join-Path $PSScriptRoot "..\data.sqlite"
$dstDir = Join-Path $PSScriptRoot "..\backups"
New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
if (Test-Path $src) {
  Copy-Item $src (Join-Path $dstDir "data-$ts.sqlite")
  Write-Host "Backup created: data-$ts.sqlite"
} else {
  Write-Host "No data.sqlite found"
}
