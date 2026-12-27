$ErrorActionPreference = 'Stop'
$bin = Join-Path $HOME '.local\bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null
$entry = Join-Path $PSScriptRoot 'relay.js'
$launcher = Join-Path $bin 'codex-relay.cmd'
$cmd = '@echo off' + "`r`n" + 'node.exe "' + $entry + '" %*' + "`r`n"
if ((Test-Path $launcher) -and ([IO.File]::ReadAllText($launcher) -ne $cmd)) {
    throw "Existing launcher at $launcher"
}
[IO.File]::WriteAllText($launcher,$cmd)
if ($entry.Contains("'")) {throw 'Use a directory without single quotes'}
$script = (Get-Content "$PSScriptRoot/launcher.sh" -Raw).Replace("ENTRY_PATH",$entry).Replace("`r","")
$encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script))
$install = 'set -eu; mkdir -p ~/.local/bin; f=~/.local/bin/codex-relay; if test -e "$f"; then echo ' + $encoded + ' | base64 -d | cmp - "$f"; else echo ' + $encoded + ' | base64 -d > "$f"; chmod 700 "$f"; fi'
wsl.exe -d Ubuntu --exec bash -c $install
if ($LASTEXITCODE) {throw 'Check the existing WSL launcher and Ubuntu installation'}
node.exe $entry status
