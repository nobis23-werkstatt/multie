<#
.SYNOPSIS
  multie orchestra.ps1 — Dünner PowerShell-7-Wrapper um `node bin/multie.mjs`.

.DESCRIPTION
  Leitet Debate, Parallel, Ping, Doctor und Compare an dieselbe Node-CLI weiter.
  Dadurch nutzen PowerShell 7 und Node.js denselben Sicherheits- und Gate-Pfad:
  `sovereign-check.mjs`, `assertSafeArgs`, Jaccard-Gate und `SECURITY_VETO`.
  Node.js (>= 18) muss im PATH liegen.

.EXAMPLE
  pwsh ./scripts/orchestra.ps1 -Aufgabe "Würde ein Air-Gap mit Kill-Switch RSI sicher machen?"
  pwsh ./scripts/orchestra.ps1 -Mode Ping -DryRun
  pwsh ./scripts/orchestra.ps1 -Mode Debate -DryRun -Aufgabe "Würde ein Air-Gap mit Kill-Switch RSI sicher machen?"
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Aufgabe = "Würde ein Air-Gap mit Kill-Switch RSI sicher machen?",

  [ValidateSet("Debate", "Parallel", "Ping", "Doctor", "Compare")]
  [string]$Mode = "Debate",

  [switch]$DryRun,

  [string]$OutDir = "runs",

  [switch]$Json,

  [switch]$NoCache,

  [int]$Timeout = 120
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

if ($PSVersionTable.PSVersion.Major -lt 7) {
  Write-Warning "Bitte PowerShell 7+ ('pwsh') verwenden! Windows PowerShell 5.1 beschädigt mehrzeilige Argumente mit Anführungszeichen."
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$cliPath = Join-Path $repoRoot "bin/multie.mjs"

if (-not (Test-Path -LiteralPath $cliPath)) {
  [Console]::Error.WriteLine("[multie Fehler] Node-CLI nicht gefunden: $cliPath")
  exit 1
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  [Console]::Error.WriteLine("[multie Fehler] Node.js (>= 18) wurde nicht im PATH gefunden. orchestra.ps1 ruft node bin/multie.mjs auf.")
  exit 1
}

$commandMap = @{
  Debate   = "debate"
  Parallel = "parallel"
  Ping     = "ping"
  Doctor   = "doctor"
  Compare  = "compare"
}

$command = $commandMap[$Mode]
$nodeArgs = [System.Collections.Generic.List[string]]::new()
$nodeArgs.Add($cliPath)
$nodeArgs.Add($command)

if ($DryRun) { $nodeArgs.Add("--dry-run") }
if ($Json) { $nodeArgs.Add("--json") }
if ($NoCache) { $nodeArgs.Add("--no-cache") }
if ($Timeout -gt 0) {
  $nodeArgs.Add("--timeout")
  $nodeArgs.Add([string]$Timeout)
}

$needsTask = $command -eq "debate" -or $command -eq "parallel"
if ($needsTask) {
  if ($OutDir) {
    $nodeArgs.Add("--out-dir")
    $nodeArgs.Add($OutDir)
  }
  $nodeArgs.Add($Aufgabe)
}

& node @($nodeArgs.ToArray())
$exitCode = $LASTEXITCODE
if ($null -eq $exitCode) { $exitCode = 0 }
exit $exitCode
