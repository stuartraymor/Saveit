# Update the installed Saveit from this source folder (app\), keeping the user's library and settings.
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\update-installed.ps1
# Prepare the pinned runtime first if needed. Keep the prior runtime and verified profile together for recovery.
$ErrorActionPreference='Stop'
$src=Join-Path (Split-Path $PSScriptRoot -Parent) 'app'
$package=Get-Content (Join-Path $src 'package.json') -Raw | ConvertFrom-Json
$version=$package.version
$pin=$package.electronVersion
if (!$pin) {throw 'Missing Electron version'}
$installDir=Join-Path $env:LOCALAPPDATA 'Programs\Saveit'
$exe=Join-Path $installDir 'Saveit.exe'
$installedApp=Join-Path $installDir 'resources\app'
if(-not(Test-Path $exe)){throw 'Saveit is not installed; run Install.cmd instead'}
if($env:SAVEIT_REVIEW_DATA -or $env:SAVEIT_SETUP_TEST_ROOT){throw 'Unexpected review-profile override'}
$backupRoot=Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) ("Saveit-library-backup-before-$version-"+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backupRoot|Out-Null
$runtimeHash=(Get-FileHash -LiteralPath $exe).Hash
$upgrade=(Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -ne $pin
function Confirm-AppFiles($folder) {
  $count=0
  foreach($f in Get-ChildItem -LiteralPath $src -Recurse -File -Force){
    $rel=$f.FullName.Substring($src.Length+1)
    if((Get-FileHash -LiteralPath $f.FullName).Hash -ne (Get-FileHash -LiteralPath (Join-Path $folder $rel)).Hash){throw ('Installed file mismatch: '+$rel)}
    $count++
  }
  return $count
}
if ($upgrade) {
  # Prepare off the live path. The installer checks the archive hash, marker and executable version.
  $prepared="$installDir.prepared-"+[guid]::NewGuid().ToString('N')
  $prior=Join-Path $backupRoot 'runtime-before'
  if ([IO.Path]::GetPathRoot($prior) -ne [IO.Path]::GetPathRoot($installDir)) {throw 'Runtime backup must be on the installation drive'}
  $installer=Join-Path (Split-Path $PSScriptRoot -Parent) 'install.ps1'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer -FromSetup -PrepareRuntime $prepared
  if ($LASTEXITCODE) {throw 'Runtime preparation failed. The installed application is unchanged.'}
  $runtimeHash=(Get-FileHash -LiteralPath (Join-Path $prepared 'Saveit.exe')).Hash
  Confirm-AppFiles (Join-Path $prepared 'resources\app') | Out-Null
}
$procs=Get-CimInstance Win32_Process -Filter "Name = 'Saveit.exe'"|Where-Object{$_.ExecutablePath -eq $exe}
# The editor handles Close by flushing pending saves and hiding to the tray.
# Never force past a failed flush or a visible capture/dialog window.
foreach($proc in $procs){
  $window=Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
  if(!$window -or !$window.MainWindowHandle.ToInt64()){continue}
  if($window.MainWindowTitle -notmatch '^Saveit \d+\.\d+\.\d+$'){throw 'Finish the current Saveit task before updating.'}
  if(!$window.CloseMainWindow()){throw 'Could not request a library flush.'}
  $deadline=(Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 200
    $window.Refresh()
    if ($window.HasExited -or !$window.MainWindowHandle.ToInt64()){break}
    if ((Get-Date) -gt $deadline){throw 'Saveit has not finished closing. Check for pending work.'}
  } while ($true)
}
$procs|ForEach-Object{Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue}
foreach($p in $procs){Wait-Process -Id $p.ProcessId -Timeout 15 -ErrorAction SilentlyContinue}
if(Get-CimInstance Win32_Process -Filter "Name = 'Saveit.exe'"|Where-Object{$_.ExecutablePath -eq $exe}){throw 'Saveit is still running'}
Copy-Item -LiteralPath $installedApp -Destination (Join-Path $backupRoot 'app-before') -Recurse
$manifest=@()
foreach($name in @('Saveit','Capture Bench')){
 $profile=Join-Path $env:APPDATA $name
 if(-not(Test-Path -LiteralPath $profile)){continue}
 $copy=Join-Path $backupRoot ('profile-'+$name)
 Copy-Item -LiteralPath $profile -Destination $copy -Recurse -Force
 foreach($f in Get-ChildItem -LiteralPath $profile -Recurse -File -Force){
  $rel=$f.FullName.Substring($profile.Length+1);$h=(Get-FileHash -LiteralPath $f.FullName).Hash
  if((Get-FileHash -LiteralPath (Join-Path $copy $rel)).Hash -ne $h){throw ('Backup verification failed: '+$rel)}
  $manifest+=[pscustomobject]@{Profile=$name;File=$rel;SHA256=$h}}}
if(-not $manifest.Count){throw 'No user profile was backed up'}
foreach($e in $manifest){
  if((Get-FileHash -LiteralPath (Join-Path (Join-Path $env:APPDATA $e.Profile) $e.File)).Hash -ne $e.SHA256){throw ('Profile changed during backup: '+$e.File)}
}
if ($upgrade) { [IO.Directory]::Move($installDir,$prior) }
try {
  if ($upgrade) { [IO.Directory]::Move($prepared,$installDir) }
  else { Get-ChildItem -LiteralPath $src -Force|Copy-Item -Destination $installedApp -Recurse -Force }
  $count=Confirm-AppFiles $installedApp
  if((Get-FileHash -LiteralPath $exe).Hash -ne $runtimeHash -or (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -ne $pin){throw 'Unexpected Electron runtime'}
  Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Saveit' DisplayVersion $version
} catch {
  if ($upgrade) {
    if (Test-Path -LiteralPath $installDir) { [IO.Directory]::Move($installDir,$prepared) }
    [IO.Directory]::Move($prior,$installDir)
  }
  throw
}
[pscustomobject]@{Version=$version;Electron=$pin;InstalledFilesVerified=$count;ProfileFilesBackedUp=$manifest.Count;Backup=$backupRoot}|ConvertTo-Json
Start-Process -FilePath $exe -WorkingDirectory $installDir
