$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
npm.cmd ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm ci failed' }
npm.cmd test
if ($LASTEXITCODE) { throw 'Core tests failed' }
npm.cmd run package
if ($LASTEXITCODE) { throw 'Build failed' }
& "$PSScriptRoot\shortcut.ps1"
foreach ($scale in @('1', '1.25', '1.5')) {
  npm.cmd run desktop -- $scale
  if ($LASTEXITCODE) { throw 'Desktop tests failed' }
}
node scripts/archive.mjs
if ($LASTEXITCODE) { throw 'Archive failed' }
