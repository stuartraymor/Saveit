# Exercise the development updater with only local disposable copies. No registry writes or app launch.
param([Parameter(Mandatory)][string]$OldRuntime,[Parameter(Mandatory)][string]$RuntimeZip)
$ErrorActionPreference='Stop'
$repo = Split-Path $PSScriptRoot -Parent
$root = Join-Path $env:TEMP ('saveit-dev-test-'+[guid]::NewGuid())
$testRepo = Join-Path $root 'source'
$env:LOCALAPPDATA = Join-Path $root 'local'
$env:APPDATA = Join-Path $root 'roaming'
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$target = Join-Path $programs 'Saveit'
$profile = Join-Path $env:APPDATA 'Capture Bench'
New-Item -ItemType Directory -Path $programs,$profile,"$testRepo\tools" -Force | Out-Null
Copy-Item -LiteralPath $OldRuntime -Destination $target -Recurse
Copy-Item -LiteralPath $RuntimeZip -Destination "$testRepo\electron.zip"
Copy-Item -LiteralPath "$repo\tools\update-installed.ps1" -Destination "$testRepo\tools"
foreach ($file in 'app','install.ps1','uninstall.ps1','Uninstall.cmd','Reinstall.cmd'){
  Copy-Item -LiteralPath (Join-Path $repo $file) -Destination $testRepo -Recurse
}
Set-Content -LiteralPath "$profile\sentinel" -Value 'keep'
$before=(Get-FileHash -LiteralPath "$target\Saveit.exe").Hash
$pin=(Get-Content -LiteralPath "$testRepo\app\package.json" -Raw|ConvertFrom-Json).electronVersion
if ((Get-Item -LiteralPath "$target\Saveit.exe").VersionInfo.ProductVersion -eq $pin){throw 'Need an older runtime for this test'}
function Set-ItemProperty { if($testState.failRegistration){throw 'Simulated registry failure'} }
function Start-Process { $testState.started=$true }
$testState=@{failRegistration=$true;started=$false}
try {
  & "$testRepo\tools\update-installed.ps1"
  throw 'Failed to simulate an error'
} catch {
  if ($_.Exception.Message -ne 'Simulated registry failure'){throw}
}
if ($testState.started -or (Get-FileHash -LiteralPath "$target\Saveit.exe").Hash -ne $before) {throw 'Rollback failed'}
Write-Output 'PASS failed registration restores the original executable'
$testState.failRegistration=$false
Start-Sleep -Seconds 1
& "$testRepo\tools\update-installed.ps1"
$backup=Get-ChildItem -LiteralPath $root -Directory -Filter 'Saveit-library-backup-*' | Sort-Object Name | Select-Object -Last 1
if (!$testState.started -or (Get-Item -LiteralPath "$target\Saveit.exe").VersionInfo.ProductVersion -ne $pin) {throw 'Upgrade failed'}
if ((Get-FileHash -LiteralPath "$($backup.FullName)\runtime-before\Saveit.exe").Hash -ne $before){throw 'Prior executable missing'}
if ((Get-Content -LiteralPath "$profile\sentinel") -ne 'keep' -or
    (Get-Content -LiteralPath "$($backup.FullName)\profile-Capture Bench\sentinel") -ne 'keep'){throw 'Profile lost'}
Write-Output "PASS verified new runtime, old runtime backup, data and profile backup in $root"
