param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs
)

$ErrorActionPreference = 'Stop'

$workspaceRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$imageOutputDir = Join-Path $workspaceRoot 'images'
$uitreeOutputDir = Join-Path $workspaceRoot 'uitree'
$focusByHdcOutputDir = Join-Path $workspaceRoot 'focusByHdc'
$accessibilityInfoOutputDir = Join-Path $workspaceRoot 'accessibilityInfo'
$processedOutputDir = Join-Path $workspaceRoot 'uitree-processed'
$focusedOutputDir = Join-Path $workspaceRoot 'uitree-focused'
$ruleDetectionOutputDir = Join-Path $workspaceRoot 'rule-detection'
$focusBoxOutputDir = Join-Path $workspaceRoot 'focus-box-images'
$issuesBoxOutputDir = Join-Path $workspaceRoot 'issues-box-images'
$suspicionDataOutputDir = Join-Path $workspaceRoot 'suspicion-data'
$suspicionBoxOutputDir = Join-Path $workspaceRoot 'suspicion-box-images'
$finalDetectionReportOutputDir = Join-Path $workspaceRoot 'final-detection-report'
$mllmResultsJsonName = 'mllm-results.json'
$mllmResultsJsonlName = 'mllm-results.jsonl'
$mllmResultsCsvName = 'mllm-results.csv'
$finalReportJsonName = 'final-detection-report.json'
$finalReportJsonlName = 'final-detection-report.jsonl'
$finalReportCsvName = 'final-detection-report.csv'

function Show-Usage {
  Write-Host 'Usage:'
  Write-Host '  .\tools\run-uitree-pipeline.ps1 --root <ets-root> [--device <target-id>] [--prefix <name>] [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]'
  Write-Host '  .\tools\run-uitree-pipeline.ps1 --root <ets-root> --tree <ui-tree-json> --image <image-path> [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]'
  Write-Host ''
  Write-Host 'Modes:'
  Write-Host '  Auto-capture mode: capture-hdc-ui -> process-uitree -> rule-detection -> draw-focus-boxes -> draw-issues-boxes -> pack-suspicion-data -> mllm-review-runner -> final-detection-report'
  Write-Host '  Manual mode: process-uitree -> rule-detection -> draw-focus-boxes -> draw-issues-boxes -> pack-suspicion-data -> mllm-review-runner -> final-detection-report'
  Write-Host '  Add --apply-focus to insert the legacy apply-focus step after process-uitree.'
}

function Get-ParsedArgs {
  param(
    [string[]]$ArgsList
  )

  $parsed = @{
    Help = $false
    Root = $null
    Tree = $null
    Image = $null
    Device = $null
    Prefix = $null
    ApplyFocus = $false
    Out = $null
    Width = $null
    Space = $null
    ReviewApiKey = $null
    ReviewModel = $null
    ReviewLimit = $null
    ReviewThinking = $null
    ReviewTimeout = $null
    ReviewRetry = $null
  }

  for ($index = 0; $index -lt $ArgsList.Count; $index += 1) {
    $token = $ArgsList[$index]
    switch ($token) {
      '--help' {
        $parsed.Help = $true
      }
      '-h' {
        $parsed.Help = $true
      }
      '--root' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --root.'
        }
        $parsed.Root = $ArgsList[$index + 1]
        $index += 1
      }
      '--tree' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --tree.'
        }
        $parsed.Tree = $ArgsList[$index + 1]
        $index += 1
      }
      '--image' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --image.'
        }
        $parsed.Image = $ArgsList[$index + 1]
        $index += 1
      }
      '--device' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --device.'
        }
        $parsed.Device = $ArgsList[$index + 1]
        $index += 1
      }
      '--prefix' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --prefix.'
        }
        $parsed.Prefix = $ArgsList[$index + 1]
        $index += 1
      }
      '--apply-focus' {
        $parsed.ApplyFocus = $true
      }
      '--out' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --out.'
        }
        $parsed.Out = $ArgsList[$index + 1]
        $index += 1
      }
      '--width' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --width.'
        }
        $parsed.Width = $ArgsList[$index + 1]
        $index += 1
      }
      '--space' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --space.'
        }
        $parsed.Space = $ArgsList[$index + 1]
        $index += 1
      }
      '--review-api-key' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --review-api-key.'
        }
        $parsed.ReviewApiKey = $ArgsList[$index + 1]
        $index += 1
      }
      '--review-model' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --review-model.'
        }
        $parsed.ReviewModel = $ArgsList[$index + 1]
        $index += 1
      }
      '--review-limit' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --review-limit.'
        }
        $parsed.ReviewLimit = $ArgsList[$index + 1]
        $index += 1
      }
      '--review-thinking' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --review-thinking.'
        }
        $parsed.ReviewThinking = $ArgsList[$index + 1]
        $index += 1
      }
      '--review-timeout' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --review-timeout.'
        }
        $parsed.ReviewTimeout = $ArgsList[$index + 1]
        $index += 1
      }
      '--review-retry' {
        if ($index + 1 -ge $ArgsList.Count) {
          throw 'Missing value for --review-retry.'
        }
        $parsed.ReviewRetry = $ArgsList[$index + 1]
        $index += 1
      }
      default {
        throw "Unknown argument: $token"
      }
    }
  }

  return $parsed
}

function Resolve-DirectoryPath {
  param(
    [string]$InputPath,
    [string]$Label
  )

  $resolved = (Resolve-Path -LiteralPath $InputPath).Path
  if (-not (Test-Path -LiteralPath $resolved -PathType Container)) {
    throw "$Label is not a directory: $resolved"
  }
  return $resolved
}

function Resolve-FilePath {
  param(
    [string]$InputPath,
    [string]$Label
  )

  $resolved = (Resolve-Path -LiteralPath $InputPath).Path
  if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
    throw "$Label is not a file: $resolved"
  }
  return $resolved
}

function Get-SafePrefix {
  param(
    [string]$PrefixValue
  )

  $trimmed = "$PrefixValue".Trim()
  if (-not $trimmed) {
    throw 'The --prefix value cannot be empty.'
  }

  $safe = [Regex]::Replace($trimmed, '[<>:"/\\|?*\x00-\x1F]', '_')
  if (-not $safe) {
    throw 'The --prefix value does not contain any usable characters.'
  }

  return $safe
}

function Get-NextAvailablePrefix {
  param(
    [string]$Seed
  )

  for ($index = 0; $index -lt 1000; $index += 1) {
    $candidate = '{0}_{1:000}' -f $Seed, $index
    $imagePath = Join-Path $imageOutputDir "$candidate.png"
    $treePath = Join-Path $uitreeOutputDir "$candidate.json"
    $focusByHdcPath = Join-Path $focusByHdcOutputDir "$candidate.json"
    $accessibilityInfoPath = Join-Path $accessibilityInfoOutputDir "$candidate.json"
    if (
      -not (Test-Path -LiteralPath $imagePath) -and
      -not (Test-Path -LiteralPath $treePath) -and
      -not (Test-Path -LiteralPath $focusByHdcPath) -and
      -not (Test-Path -LiteralPath $accessibilityInfoPath)
    ) {
      return $candidate
    }
  }

  throw "Could not allocate an output name for prefix seed: $Seed"
}

function Get-ProcessedOutputPath {
  param(
    [string]$TreePath
  )

  return Join-Path $processedOutputDir "$([System.IO.Path]::GetFileNameWithoutExtension($TreePath)).processed.json"
}

function Get-FocusedOutputPath {
  param(
    [string]$TreePath
  )

  return Join-Path $focusedOutputDir "$([System.IO.Path]::GetFileNameWithoutExtension($TreePath)).processed.focus.json"
}

function Get-FocusBoxOutputPath {
  param(
    [string]$ImagePath
  )

  $extension = [System.IO.Path]::GetExtension($ImagePath)
  $baseName = [System.IO.Path]::GetFileNameWithoutExtension($ImagePath)
  return Join-Path $focusBoxOutputDir "$baseName.focus-box$extension"
}

function Get-RuleDetectionOutputPath {
  param(
    [string]$FocusedTreePath
  )

  return Join-Path $ruleDetectionOutputDir "$([System.IO.Path]::GetFileNameWithoutExtension($FocusedTreePath)).rules.json"
}

function Get-IssuesBoxOutputPath {
  param(
    [string]$ImagePath
  )

  $extension = [System.IO.Path]::GetExtension($ImagePath)
  $baseName = [System.IO.Path]::GetFileNameWithoutExtension($ImagePath)
  return Join-Path $issuesBoxOutputDir "$baseName.issues-box$extension"
}

function Get-SuspicionDataOutputPath {
  param(
    [string]$FocusedTreePath
  )

  return Join-Path $suspicionDataOutputDir "$([System.IO.Path]::GetFileNameWithoutExtension($FocusedTreePath))-suspicion-data"
}

function Get-MllmResultsJsonPath {
  param(
    [string]$PackagePath
  )

  return Join-Path $PackagePath $mllmResultsJsonName
}

function Get-MllmResultsJsonlPath {
  param(
    [string]$PackagePath
  )

  return Join-Path $PackagePath $mllmResultsJsonlName
}

function Get-MllmResultsCsvPath {
  param(
    [string]$PackagePath
  )

  return Join-Path $PackagePath $mllmResultsCsvName
}

function Get-SuspicionBoxOutputPath {
  param(
    [string]$IssuesImagePath
  )

  $extension = [System.IO.Path]::GetExtension($IssuesImagePath)
  $baseName = [System.IO.Path]::GetFileNameWithoutExtension($IssuesImagePath)
  if ($baseName.EndsWith('.issues-box')) {
    $baseName = $baseName.Substring(0, $baseName.Length - '.issues-box'.Length)
  }
  return Join-Path $suspicionBoxOutputDir "$baseName.suspicion-box$extension"
}

function Get-FinalDetectionReportOutputDir {
  param(
    [string]$RulesJsonPath
  )

  $baseName = [System.IO.Path]::GetFileNameWithoutExtension($RulesJsonPath)
  if ($baseName.EndsWith('.rules')) {
    $baseName = $baseName.Substring(0, $baseName.Length - '.rules'.Length)
  }
  return Join-Path $finalDetectionReportOutputDir "$baseName.final-detection-report"
}

function Get-FinalDetectionReportJsonPath {
  param(
    [string]$ReportDirPath
  )

  return Join-Path $ReportDirPath $finalReportJsonName
}

function Get-FinalDetectionReportJsonlPath {
  param(
    [string]$ReportDirPath
  )

  return Join-Path $ReportDirPath $finalReportJsonlName
}

function Get-FinalDetectionReportCsvPath {
  param(
    [string]$ReportDirPath
  )

  return Join-Path $ReportDirPath $finalReportCsvName
}

function Invoke-NativeCommand {
  param(
    [string]$Executable,
    [string[]]$Arguments,
    [string]$Label
  )

  & $Executable @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Label failed with exit code $LASTEXITCODE."
  }
}

$parsedArgs = Get-ParsedArgs -ArgsList $CliArgs
if ($parsedArgs.Help -or -not $parsedArgs.Root) {
  Show-Usage
  if ($parsedArgs.Help) {
    exit 0
  }
  exit 1
}

$etsRoot = Resolve-DirectoryPath -InputPath $parsedArgs.Root -Label 'ETS root'
$hasTree = [bool]$parsedArgs.Tree
$hasImage = [bool]$parsedArgs.Image
$shouldApplyFocus = [bool]$parsedArgs.ApplyFocus

if ($hasTree -ne $hasImage) {
  throw 'The --tree and --image options must be provided together.'
}

if ($hasTree -and ($parsedArgs.Device -or $parsedArgs.Prefix)) {
  throw 'The --device and --prefix options are only available in auto-capture mode.'
}

New-Item -ItemType Directory -Force -Path $imageOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $uitreeOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $focusByHdcOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $accessibilityInfoOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $processedOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $focusedOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $ruleDetectionOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $focusBoxOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $issuesBoxOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $suspicionDataOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $suspicionBoxOutputDir | Out-Null
New-Item -ItemType Directory -Force -Path $finalDetectionReportOutputDir | Out-Null

if ($hasTree) {
  $treePath = Resolve-FilePath -InputPath $parsedArgs.Tree -Label 'UI tree JSON'
  $imagePath = Resolve-FilePath -InputPath $parsedArgs.Image -Label 'UI screenshot'
  $processStepNumber = 1
  $totalSteps = if ($shouldApplyFocus) { 8 } else { 7 }
} else {
  $totalSteps = if ($shouldApplyFocus) { 9 } else { 8 }
  $capturePrefix = if ($parsedArgs.Prefix) {
    Get-SafePrefix -PrefixValue $parsedArgs.Prefix
  } else {
    Get-NextAvailablePrefix -Seed ('ui_{0}' -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
  }

  $treePath = Join-Path $uitreeOutputDir "$capturePrefix.json"
  $imagePath = Join-Path $imageOutputDir "$capturePrefix.png"
  $focusByHdcPath = Join-Path $focusByHdcOutputDir "$capturePrefix.json"
  $accessibilityInfoPath = Join-Path $accessibilityInfoOutputDir "$capturePrefix.json"
  if (
    $parsedArgs.Prefix -and
    (
      (Test-Path -LiteralPath $treePath) -or
      (Test-Path -LiteralPath $imagePath) -or
      (Test-Path -LiteralPath $focusByHdcPath) -or
      (Test-Path -LiteralPath $accessibilityInfoPath)
    )
  ) {
    throw "Output files already exist for prefix `"$capturePrefix`". Choose another --prefix value."
  }

  $captureScriptPath = Join-Path $PSScriptRoot 'capture-hdc-ui.ps1'
  $captureArgs = @('--prefix', $capturePrefix)
  if ($parsedArgs.Device) {
    $captureArgs += @('--device', $parsedArgs.Device)
  }

  Write-Host "[1/$totalSteps] Capturing UI tree and screenshot via HDC..."
  & $captureScriptPath @captureArgs

  if (-not (Test-Path -LiteralPath $treePath -PathType Leaf)) {
    throw "Captured UI tree was not created: $treePath"
  }
  if (-not (Test-Path -LiteralPath $imagePath -PathType Leaf)) {
    throw "Captured screenshot was not created: $imagePath"
  }

  $processStepNumber = 2
}

$processedTreePath = Get-ProcessedOutputPath -TreePath $treePath
$focusedTreePath = Get-FocusedOutputPath -TreePath $treePath
$detectionTreePath = if ($shouldApplyFocus) { $focusedTreePath } else { $processedTreePath }
$ruleDetectionPath = Get-RuleDetectionOutputPath -FocusedTreePath $detectionTreePath
$focusBoxImagePath = Get-FocusBoxOutputPath -ImagePath $imagePath
$suspicionPackagePath = Get-SuspicionDataOutputPath -FocusedTreePath $detectionTreePath
$mllmResultsJsonPath = Get-MllmResultsJsonPath -PackagePath $suspicionPackagePath
$mllmResultsJsonlPath = Get-MllmResultsJsonlPath -PackagePath $suspicionPackagePath
$mllmResultsCsvPath = Get-MllmResultsCsvPath -PackagePath $suspicionPackagePath
$finalImagePath = if ($parsedArgs.Out) {
  [System.IO.Path]::GetFullPath($parsedArgs.Out)
} else {
  Get-IssuesBoxOutputPath -ImagePath $imagePath
}
$suspicionBoxImagePath = Get-SuspicionBoxOutputPath -IssuesImagePath $finalImagePath
$finalDetectionReportDirPath = Get-FinalDetectionReportOutputDir -RulesJsonPath $ruleDetectionPath
$finalDetectionReportJsonPath = Get-FinalDetectionReportJsonPath -ReportDirPath $finalDetectionReportDirPath
$finalDetectionReportJsonlPath = Get-FinalDetectionReportJsonlPath -ReportDirPath $finalDetectionReportDirPath
$finalDetectionReportCsvPath = Get-FinalDetectionReportCsvPath -ReportDirPath $finalDetectionReportDirPath

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $ruleDetectionPath) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $focusBoxImagePath) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $finalImagePath) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $suspicionPackagePath) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $suspicionBoxImagePath) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $finalDetectionReportDirPath) | Out-Null

$processScriptPath = Join-Path $PSScriptRoot 'process-uitree.js'
$applyFocusScriptPath = Join-Path $PSScriptRoot 'apply-focus.js'
$ruleDetectionScriptPath = Join-Path $PSScriptRoot 'rule-detection.js'
$drawFocusBoxesScriptPath = Join-Path $PSScriptRoot 'draw-focus-boxes.py'
$drawIssuesBoxesScriptPath = Join-Path $PSScriptRoot 'draw-issues-boxes.py'
$packSuspicionDataScriptPath = Join-Path $PSScriptRoot 'pack-suspicion-data.py'
$mllmReviewRunnerScriptPath = Join-Path $PSScriptRoot 'mllm-review-runner.py'
$finalDetectionReportScriptPath = Join-Path $PSScriptRoot 'final-detection-report.py'
$pythonCommand = if ($env:PYTHON) { $env:PYTHON } else { 'python' }

Write-Host "[$processStepNumber/$totalSteps] Processing UI tree..."
Invoke-NativeCommand -Executable 'node' -Arguments @($processScriptPath, '--tree', $treePath, '--root', $etsRoot, '--out', $processedTreePath) -Label 'process-uitree.js'

$nextStepNumber = $processStepNumber + 1
if ($shouldApplyFocus) {
  Write-Host "[$nextStepNumber/$totalSteps] Preparing focused tree..."
  Invoke-NativeCommand -Executable 'node' -Arguments @($applyFocusScriptPath, '--tree', $processedTreePath, '--out', $focusedTreePath) -Label 'apply-focus.js'
  $nextStepNumber += 1
}

Write-Host "[$nextStepNumber/$totalSteps] Detecting focus issues..."
Invoke-NativeCommand -Executable 'node' -Arguments @($ruleDetectionScriptPath, '--tree', $detectionTreePath, '--out', $ruleDetectionPath) -Label 'rule-detection.js'

$nextStepNumber += 1
$drawArgs = @($drawFocusBoxesScriptPath, '--tree', $detectionTreePath, '--image', $imagePath, '--out', $focusBoxImagePath)
if ($parsedArgs.Width) {
  $drawArgs += @('--width', $parsedArgs.Width)
}
if ($parsedArgs.Space) {
  $drawArgs += @('--space', $parsedArgs.Space)
}

Write-Host "[$nextStepNumber/$totalSteps] Drawing focus boxes..."
Invoke-NativeCommand -Executable $pythonCommand -Arguments $drawArgs -Label 'draw-focus-boxes.py'

$nextStepNumber += 1
$drawIssueArgs = @($drawIssuesBoxesScriptPath, '--rules', $ruleDetectionPath, '--image', $focusBoxImagePath, '--out', $finalImagePath)
if ($parsedArgs.Width) {
  $drawIssueArgs += @('--width', $parsedArgs.Width)
}
if ($parsedArgs.Space) {
  $drawIssueArgs += @('--space', $parsedArgs.Space)
}

Write-Host "[$nextStepNumber/$totalSteps] Drawing issue boxes..."
Invoke-NativeCommand -Executable $pythonCommand -Arguments $drawIssueArgs -Label 'draw-issues-boxes.py'

$nextStepNumber += 1
$packSuspicionArgs = @($packSuspicionDataScriptPath, '--rules', $ruleDetectionPath, '--tree', $detectionTreePath, '--image', $imagePath, '--root', $etsRoot, '--out', $suspicionPackagePath)
if ($parsedArgs.Width) {
  $packSuspicionArgs += @('--width', $parsedArgs.Width)
}
if ($parsedArgs.Space) {
  $packSuspicionArgs += @('--space', $parsedArgs.Space)
}

Write-Host "[$nextStepNumber/$totalSteps] Packing suspicion data..."
Invoke-NativeCommand -Executable $pythonCommand -Arguments $packSuspicionArgs -Label 'pack-suspicion-data.py'

$nextStepNumber += 1
$reviewArgs = @($mllmReviewRunnerScriptPath, '--input', $suspicionPackagePath)
if ($parsedArgs.ReviewApiKey) {
  $reviewArgs += @('--api-key', $parsedArgs.ReviewApiKey)
}
if ($parsedArgs.ReviewModel) {
  $reviewArgs += @('--model', $parsedArgs.ReviewModel)
}
if ($parsedArgs.ReviewLimit) {
  $reviewArgs += @('--limit', $parsedArgs.ReviewLimit)
}
if ($parsedArgs.ReviewThinking) {
  $reviewArgs += @('--thinking', $parsedArgs.ReviewThinking)
}
if ($parsedArgs.ReviewTimeout) {
  $reviewArgs += @('--timeout', $parsedArgs.ReviewTimeout)
}
if ($parsedArgs.ReviewRetry) {
  $reviewArgs += @('--retry', $parsedArgs.ReviewRetry)
}

Write-Host "[$nextStepNumber/$totalSteps] Reviewing suspicions with MLLM..."
Invoke-NativeCommand -Executable $pythonCommand -Arguments $reviewArgs -Label 'mllm-review-runner.py'
if (-not (Test-Path -LiteralPath $mllmResultsJsonPath -PathType Leaf)) {
  throw "MLLM review JSON was not created: $mllmResultsJsonPath"
}
if (-not (Test-Path -LiteralPath $mllmResultsJsonlPath -PathType Leaf)) {
  throw "MLLM review JSONL was not created: $mllmResultsJsonlPath"
}
if (-not (Test-Path -LiteralPath $mllmResultsCsvPath -PathType Leaf)) {
  throw "MLLM review CSV was not created: $mllmResultsCsvPath"
}

$finalReportArgs = @($finalDetectionReportScriptPath, '--mllm', $mllmResultsJsonPath, '--image', $finalImagePath, '--rules', $ruleDetectionPath, '--root', $etsRoot, '--image-out', $suspicionBoxImagePath, '--report-out', $finalDetectionReportDirPath)
if ($parsedArgs.Width) {
  $finalReportArgs += @('--width', $parsedArgs.Width)
}
if ($parsedArgs.Space) {
  $finalReportArgs += @('--space', $parsedArgs.Space)
}

$nextStepNumber += 1
Write-Host "[$nextStepNumber/$totalSteps] Building final detection report..."
Invoke-NativeCommand -Executable $pythonCommand -Arguments $finalReportArgs -Label 'final-detection-report.py'
if (-not (Test-Path -LiteralPath $suspicionBoxImagePath -PathType Leaf)) {
  throw "Final suspicion-box image was not created: $suspicionBoxImagePath"
}
if (-not (Test-Path -LiteralPath $finalDetectionReportJsonPath -PathType Leaf)) {
  throw "Final detection report JSON was not created: $finalDetectionReportJsonPath"
}
if (-not (Test-Path -LiteralPath $finalDetectionReportJsonlPath -PathType Leaf)) {
  throw "Final detection report JSONL was not created: $finalDetectionReportJsonlPath"
}
if (-not (Test-Path -LiteralPath $finalDetectionReportCsvPath -PathType Leaf)) {
  throw "Final detection report CSV was not created: $finalDetectionReportCsvPath"
}

Write-Host ''
Write-Host "Captured tree: $treePath"
Write-Host "Captured image: $imagePath"
Write-Host "Processed tree: $processedTreePath"
if ($shouldApplyFocus) {
  Write-Host "Focused tree: $focusedTreePath"
}
Write-Host "Detection tree: $detectionTreePath"
Write-Host "Rule-detection JSON: $ruleDetectionPath"
Write-Host "Focus-box image: $focusBoxImagePath"
Write-Host "Issues-box image: $finalImagePath"
Write-Host "Suspicion-data package: $suspicionPackagePath"
Write-Host "MLLM review JSON: $mllmResultsJsonPath"
Write-Host "MLLM review JSONL: $mllmResultsJsonlPath"
Write-Host "MLLM review CSV: $mllmResultsCsvPath"
Write-Host "Suspicion-box image: $suspicionBoxImagePath"
Write-Host "Final detection report directory: $finalDetectionReportDirPath"
Write-Host "Final detection report JSON: $finalDetectionReportJsonPath"
Write-Host "Final detection report JSONL: $finalDetectionReportJsonlPath"
Write-Host "Final detection report CSV: $finalDetectionReportCsvPath"
