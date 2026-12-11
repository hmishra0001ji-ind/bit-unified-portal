param([string]$BackupFile)
$ErrorActionPreference = "Stop"
if (-not $BackupFile) { Write-Error "Usage: restore.ps1 -BackupFile backups\\data-....sqlite"; exit 1 }
$dst = Join-Path $PSScriptRoot "..\data.sqlite"
Copy-Item $BackupFile $dst -Force
Write-Host "Restored $BackupFile to data.sqlite"
