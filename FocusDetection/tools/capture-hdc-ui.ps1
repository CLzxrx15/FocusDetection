param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs
)

$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'capture-hdc-ui.js'
$nodeCommand = if ($env:NODE) { $env:NODE } else { 'node' }

& $nodeCommand $scriptPath @CliArgs
exit $LASTEXITCODE
