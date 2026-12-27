$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$target = (Resolve-Path -LiteralPath (Join-Path $root '运行\庭院.exe')).Path
$path = Join-Path $root '启动庭院.lnk'
$factory = New-Object -ComObject WScript.Shell
$link = $factory.CreateShortcut($path)
$link.TargetPath = $target
$link.WorkingDirectory = Split-Path -Parent $target
$link.IconLocation = "$target,0"
$link.Description = '庭院 · Courtyard'
$link.Save()
$verify = $factory.CreateShortcut($path)
if ($verify.TargetPath -ne $target -or $verify.Arguments) { throw 'Unexpected shortcut target' }
Write-Output $verify.TargetPath
