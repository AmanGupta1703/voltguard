# Windows PowerShell 5.1 / PowerShell 7. Read-only apart from temporary report files.
[CmdletBinding()]
param(
    [string]$Binary,
    [switch]$DemoOnly,
    [switch]$Energy
)
$ErrorActionPreference = "Stop"
if (!$DemoOnly -and $env:OS -ne 'Windows_NT') { throw "Use -DemoOnly outside Windows." }
if ($Binary) {
    $tool = (Resolve-Path -LiteralPath $Binary).Path
    $prefix = @()
} else {
    $tool = (Get-Command node -CommandType Application).Source
    $prefix = @((Resolve-Path (Join-Path $PSScriptRoot '../dist/cli.js')).Path)
}
if ($DemoOnly) { $prefix += '--demo' }
function Invoke-VoltGuardCheck {
    param([string[]]$Arguments)
    $lines = & $tool @prefix @Arguments
    if ($LASTEXITCODE -ne 0) { throw "VoltGuard failed with exit $LASTEXITCODE for $Arguments" }
    return ($lines -join [Environment]::NewLine)
}
$temp = Join-Path ([IO.Path]::GetTempPath()) ("voltguard-check-" + [Guid]::NewGuid())
$null = New-Item -Path $temp -ItemType Directory
try {
    $version = Invoke-VoltGuardCheck -Arguments @('--version')
    Write-Host "Testing VoltGuard $version"
    $raw = Invoke-VoltGuardCheck -Arguments @('status','--json')
    $status = $raw | ConvertFrom-Json
    if (!$status.sample.state) { throw 'Missing state in status JSON.' }
    if ($DemoOnly -and $status.source -ne 'SIMULATED') { throw 'Expected demo mode.' }
    if (!$DemoOnly -and $status.source -ne 'Windows') { throw 'Expected Windows provider.' }
    Write-Host "Battery state: $($status.sample.state)"
    $null = Invoke-VoltGuardCheck -Arguments @('doctor')
    $null = Invoke-VoltGuardCheck -Arguments @('diagnose')
    $preview = Invoke-VoltGuardCheck -Arguments @('optimize','--profile','battery-saver','--dry-run')
    if ($preview -notmatch 'Dry run') { throw "Dry-run confirmation missing." }
    $path = Join-Path $temp 'diagnostics.json'
    $native = if ($Energy) { 'both' } else { 'battery' }
    $null = Invoke-VoltGuardCheck -Arguments @('report','--format','json','--native',$native,'--output',$path)
    $report = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
    if (!$report.snapshot.plan.id -or !$report.snapshot.machine.os) { throw 'Incomplete report.' }
    if ($report.native.warnings.Count) { Write-Warning 'Review optional native report warnings above.' }
    Write-Host 'Smoke checks passed. No power settings changed.'
} finally {
    Remove-Item -LiteralPath $temp -Recurse -Force
}
