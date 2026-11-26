param(
  [Parameter(Mandatory = $true)]
  [string]$Root,

  [switch]$Write
)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$jsPath = Join-Path $scriptDir 'add-arkui-keys.js'

$arguments = @($jsPath, '--root', $Root)
if ($Write) {
  $arguments += '--write'
}

& node $arguments
exit $LASTEXITCODE
