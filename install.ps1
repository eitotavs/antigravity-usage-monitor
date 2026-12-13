#Requires -Version 5.1
<#
.SYNOPSIS
  Installs Antigravity Usage Monitor (MCP App plugin) into ~/.gemini/config/plugins/usage-monitor
.EXAMPLE
  irm https://raw.githubusercontent.com/eitotavs/antigravity-usage-monitor/main/install.ps1 | iex
#>

$ErrorActionPreference = 'Stop'

$RepoOwner = 'eitotavs'
$RepoName = 'antigravity-usage-monitor'
$Branch = 'main'

function Assert-NodeVersion {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    throw 'Node.js >= 18 is required. Install it from https://nodejs.org and re-run this script.'
  }
  $ver = (& node -v).Trim().TrimStart('v')
  $major = [int]($ver.Split('.')[0])
  if ($major -lt 18) {
    throw "Node.js >= 18 is required (found v$ver)."
  }
  Write-Host "Using Node.js v$ver" -ForegroundColor Cyan
}

Assert-NodeVersion

$localMode = $false
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot 'package.json')) -and (Test-Path (Join-Path $PSScriptRoot 'scripts\build.mjs'))) {
  $localMode = $true
}

$workDir = $null
$cleanupTemp = $false

try {
  if ($localMode) {
    $workDir = $PSScriptRoot
    Write-Host "Installing from local repository: $workDir" -ForegroundColor Cyan
  } else {
    $tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("ag-usage-monitor-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $tmpRoot -Force | Out-Null
    $cleanupTemp = $true

    $zipUrl = "https://github.com/$RepoOwner/$RepoName/archive/refs/heads/$Branch.zip"
    $zipPath = Join-Path $tmpRoot 'repo.zip'
    Write-Host "Downloading $RepoOwner/$RepoName ($Branch)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing

    Expand-Archive -Path $zipPath -DestinationPath $tmpRoot -Force
    $extracted = Get-ChildItem -Path $tmpRoot -Directory | Select-Object -First 1
    if (-not $extracted) {
      throw 'Failed to extract repository archive.'
    }
    $workDir = $extracted.FullName
  }

  Push-Location $workDir
  try {
    Write-Host 'Installing build dependencies...' -ForegroundColor Cyan
    & npm.cmd install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }

    Write-Host 'Building plugin bundle...' -ForegroundColor Cyan
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed.' }

    Write-Host 'Installing plugin into Antigravity...' -ForegroundColor Cyan
    & npm.cmd run install:local
    if ($LASTEXITCODE -ne 0) { throw 'Plugin installation failed.' }
  } finally {
    Pop-Location
  }

  Write-Host ''
  Write-Host 'Done! Open Google Antigravity 2.0 and click "Usage Monitor" in the left sidebar.' -ForegroundColor Green
} finally {
  if ($cleanupTemp -and $tmpRoot -and (Test-Path $tmpRoot)) {
    Remove-Item -Path $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
