# Use a pinned official runtime archive. No downloads, shortcuts, or real profile changes.
param([Parameter(Mandatory)][string]$RuntimeZip)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP ('saveit-reinstall-' + [guid]::NewGuid())
$env:SAVEIT_REVIEW_DATA = Join-Path $root 'profile'
$env:SAVEIT_SETUP_TEST_ROOT = Join-Path $root 'sandbox'
$existing = Join-Path $env:SAVEIT_SETUP_TEST_ROOT 'Programs\Saveit'
New-Item -ItemType Directory -Path $existing,(Join-Path $root 'app') -Force | Out-Null
Set-Content -LiteralPath (Join-Path $existing 'previous.txt') -Value 'keep'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\install.ps1') -Destination $root
# A missing application payload file after extraction must not destroy a usable prior install.
Set-Content -LiteralPath (Join-Path $root 'app\main.js') -Value '// fixture'
# A stale side-by-side archive (for example from Electron 33) must be rejected and left intact.
$archive = Join-Path $root 'electron.zip'
Set-Content -LiteralPath $archive -Value 'untrusted runtime'
$log = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'install.ps1') -FromSetup
if ($LASTEXITCODE -eq 0 -or !($log -match '##E .*fingerprint') -or ($log -match '##P 76')) {throw 'Expected rejection before staging'}
if ((Get-Content -LiteralPath $archive) -ne 'untrusted runtime' -or !(Test-Path -LiteralPath (Join-Path $existing 'previous.txt'))) {throw 'Unexpected changes after archive rejection'}
Write-Output 'PASS untrusted runtime rejected without changing the existing installation or archive'
Copy-Item -LiteralPath $RuntimeZip -Destination $archive -Force
$log = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'install.ps1') -FromSetup
Write-Output $log
if ($LASTEXITCODE -eq 0 -or !($log -match '##P 90') -or !($log -match '##E')) {throw 'Expected a failure during payload copy'}
if (!(Test-Path -LiteralPath (Join-Path $existing 'previous.txt'))) {throw "Previous application lost in $root"}
if (@(Get-ChildItem (Split-Path $existing -Parent)).Count -ne 1) {throw 'Staging folder left behind'}
Write-Output 'PASS Failed setup leaves the previous application intact and cleans staging'
if ((Resolve-Path $root).Path -eq $root -and (Split-Path $root -Leaf) -like 'saveit-reinstall-*') {
  Remove-Item -LiteralPath $root -Recurse -Force
}
