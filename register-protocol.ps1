$nodePath = (Get-Command node).Source
$launcherPath = Join-Path (Get-Location).Path "launcher.js"
$baseKey = "HKCU:\Software\Classes\mrgoda"

New-Item -Path $baseKey -Force | Out-Null
Set-ItemProperty -Path $baseKey -Name "(Default)" -Value "URL:mrgoda Protocol"
Set-ItemProperty -Path $baseKey -Name "URL Protocol" -Value ""

$cmdKey = "$baseKey\shell\open\command"
New-Item -Path $cmdKey -Force | Out-Null
Set-ItemProperty -Path $cmdKey -Name "(Default)" -Value "`"$nodePath`" `"$launcherPath`" `"%1`""

Write-Host "Protocole mrgoda:// enregistré vers : $launcherPath"