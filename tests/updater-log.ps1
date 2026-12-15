# Check the real updater logging function with a temporary lock during rollback.
$ErrorActionPreference='Stop'
$scriptPath=Join-Path $PSScriptRoot '..\app\updater.ps1'
$ast=[Management.Automation.Language.Parser]::ParseFile($scriptPath,[ref]$null,[ref]$null)
$def=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Log'},$true)
. ([scriptblock]::Create($def.Extent.Text))
Add-Type -TypeDefinition @'
using System.IO;
using System.Threading;
public static class ReaderLock {
  public static void Hold(string file) {
    var f = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read);
    ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(180); f.Dispose(); });
  }
}
'@
$LogFile=[IO.Path]::GetTempFileName()
try {
  Log 'starting'
  [ReaderLock]::Hold($LogFile)
  Log 'result: rolled-back'
  Start-Sleep -Milliseconds 250
  Log 'started the previous version'
  $lines=Get-Content -LiteralPath $LogFile
  if ($lines.Count -ne 3 -or $lines[1] -notmatch 'result: rolled-back$') {throw 'The rollback record was lost during reader contention'}
  Write-Output 'PASS rollback log survives transient reader contention'
} finally {Remove-Item -LiteralPath $LogFile -Force}
