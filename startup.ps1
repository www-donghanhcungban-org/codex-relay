[CmdletBinding()]
param([ValidateSet('Status','Enable','Disable')] [string]$Action='Status')

$ErrorActionPreference = 'Stop'
$startup = [Environment]::GetFolderPath('Startup')
if (-not $startup) { throw 'Windows Startup folder unavailable.' }
$file = Join-Path $startup 'Codex Relay.lnk'
$entry = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'relay.js')).Path
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$hostPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -Command "& ''{0}'' ''{1}'' status"' -f $node.Replace("'","''"),$entry.Replace("'","''")
$shell = New-Object -ComObject WScript.Shell
$exists = Test-Path -LiteralPath $file
$link = $shell.CreateShortcut($file)
if ($exists -and ($link.TargetPath -ne $hostPath -or $link.Arguments -cne $arguments)) {
    throw 'A different shortcut owns this name. Inspect it in the Startup folder.'
}

if ($Action -eq 'Enable') {
    if (-not $exists) {
        $link.TargetPath = $hostPath
        $link.Arguments = $arguments
        $link.WorkingDirectory = $PSScriptRoot
        $link.WindowStyle = 7
        $link.Save()
    }
    & $node $entry status
    if ($LASTEXITCODE) { throw 'Relay health check failed.' }
}
if ($Action -eq 'Disable' -and $exists) {
    Remove-Item -LiteralPath $file
}
[pscustomobject]@{ Enabled = (Test-Path -LiteralPath $file) }
