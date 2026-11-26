param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs
)

$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'run-mutation-experiment-pipeline.js'
& node $scriptPath @CliArgs
exit $LASTEXITCODE
