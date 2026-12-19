<#
.SYNOPSIS
  Package dsh-xshell-bridge into a clean, directly deployable DSH plugin archive.
.DESCRIPTION
  Creates dist\dsh-xshell-bridge-<version>.zip (and .tgz if npm is available)
  containing only the runtime plugin files (excludes tests, local overrides, and temp files).
#>
[CmdletBinding()]
param(
  [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"
$BridgeRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PkgJson = Get-Content (Join-Path $BridgeRoot "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$PkgName = $PkgJson.name
$PkgVersion = $PkgJson.version

if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $BridgeRoot "dist"
}
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

$StageParent = Join-Path ([System.IO.Path]::GetTempPath()) ("dsh-pack-" + [System.Guid]::NewGuid().ToString("N"))
$StageDir = Join-Path $StageParent $PkgName
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

$IncludeItems = @(
  "package.json",
  "cordis.patch.yml",
  "policy-overrides.example.json",
  "LICENSE",
  "README.md",
  "README.zh.md",
  "SECURITY.md",
  "CHANGELOG.md",
  "DINGTALK_APPROVAL.md",
  "DINGTALK_APPROVAL_AI_RUNBOOK.md",
  "assets",
  "plugin",
  "src",
  "bin",
  "native",
  "xshell",
  "templates"
)

try {
  foreach ($item in $IncludeItems) {
    $srcPath = Join-Path $BridgeRoot $item
    if (Test-Path $srcPath) {
      $dstPath = Join-Path $StageDir $item
      Copy-Item -Path $srcPath -Destination $dstPath -Recurse -Force
    }
  }

  $ZipPath = Join-Path $OutDir "$PkgName-$PkgVersion.zip"
  if (Test-Path $ZipPath) {
    Remove-Item $ZipPath -Force
  }
  Compress-Archive -Path $StageDir -DestinationPath $ZipPath -CompressionLevel Optimal
  Write-Output "[OK] Built plugin zip: $ZipPath"

  $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
  if ($npmCmd) {
    Push-Location $BridgeRoot
    try {
      & npm pack --pack-destination $OutDir | Out-Null
      $TgzPath = Join-Path $OutDir "$PkgName-$PkgVersion.tgz"
      if (Test-Path $TgzPath) {
        Write-Output "[OK] Built plugin tgz: $TgzPath"
      }
    } finally {
      Pop-Location
    }
  }
} finally {
  if (Test-Path $StageParent) {
    Remove-Item $StageParent -Recurse -Force -ErrorAction SilentlyContinue
  }
}
