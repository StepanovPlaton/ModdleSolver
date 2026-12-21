param(
  [ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$name = 'org.moodle_solver.openai'
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
if ($Uninstall) {
  if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key }
  Write-Output 'Chrome registration removed. Sign out before uninstalling to revoke the session.'
  exit
}

# Unpacked extensions without a manifest key use the normalized UTF-16LE path on Windows.
if (!$ExtensionId) {
  $root = (Get-Item -LiteralPath $PSScriptRoot).Parent.FullName
  $root = $root.Substring(0,1).ToUpperInvariant() + $root.Substring(1)
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::Unicode.GetBytes($root))
  $ExtensionId = -join ($hash[0..15] | ForEach-Object {
    [char](97 + ($_ -shr 4))
    [char](97 + ($_ -band 15))
  })
}
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if ([int](& $node -p "process.versions.node.split('.')[0]") -lt 22) {
  throw 'Install Node.js 22 or newer.'
}
$dir = Join-Path $env:LOCALAPPDATA "MoodleSolver\$ExtensionId"
New-Item -ItemType Directory -Path $dir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host.mjs') -Destination $dir -Force
$launcher = Join-Path $dir 'run.cmd'
$manifest = Join-Path $dir 'host.json'
$utf8 = New-Object Text.UTF8Encoding($false)
$command = '@echo off' + [Environment]::NewLine + 'chcp 65001 >nul' + [Environment]::NewLine +
  '"' + $node.Replace('%','%%') + '" "%~dp0host.mjs"'
[IO.File]::WriteAllText($launcher, $command, $utf8)
$json = @{
  name = $name
  description = 'Moodle Solver - Sign in with ChatGPT'
  path = $launcher
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
[IO.File]::WriteAllText($manifest, $json, $utf8)
if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
Set-Item -LiteralPath $key -Value $manifest
Write-Output "Installed for Chrome extension $ExtensionId in $dir"
