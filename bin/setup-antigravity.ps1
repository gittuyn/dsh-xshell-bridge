$ErrorActionPreference = 'Stop'
$cmd = Join-Path $PSScriptRoot 'dsh-xshell.cmd'
& $cmd setup-antigravity
exit $LASTEXITCODE
