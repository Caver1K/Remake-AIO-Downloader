# Started by setup.bat. Works in the PowerShell 5.1 that comes with Windows.
param([string]$Command = 'start')
Set-Location $PSScriptRoot

function Stop-WithError([string]$Text) {
	Write-Host $Text -ForegroundColor Red
	exit 1
}

function Test-Tool([string]$Name) {
	return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Test-Running([string]$Name) {
	if (-not (Test-Tool $Name)) { return $false }
	& cmd /c "$Name info >nul 2>&1"
	return $LASTEXITCODE -eq 0
}

function Find-Compose {
	if (Test-Running 'docker') { return 'docker' }
	if (Test-Running 'podman') { return 'podman' }
	if (Test-Tool 'docker') { Stop-WithError 'Docker Desktop is installed but not running. Start it, wait until it is ready, then run this again.' }
	if (Test-Tool 'podman') { Stop-WithError 'Podman is installed but not running. Start Podman Desktop, wait until it is ready, then run this again.' }
	Stop-WithError "Docker Desktop is missing. Install it with this command, restart the PC, then run this again:`n  winget install Docker.DockerDesktop"
}

function Invoke-Compose {
	& $script:Engine compose @args
	if ($LASTEXITCODE -ne 0) { Stop-WithError "That did not work. The lines above say why." }
}

function New-Password {
	$chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
	$bytes = New-Object byte[] 24
	$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
	$rng.GetBytes($bytes)
	return -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

function Initialize-Env {
	$file = Join-Path $PSScriptRoot '.env'
	if (Test-Path $file) { return }
	$text = "DB_PASSWORD=$(New-Password)`nADMIN_PASSWORD=$(New-Password)`nAIO_PORT=8080`n"
	# Without a byte order mark: compose would read it as part of the first name.
	[System.IO.File]::WriteAllText($file, $text, (New-Object System.Text.UTF8Encoding $false))
}

function Read-Env {
	$values = @{}
	foreach ($line in Get-Content (Join-Path $PSScriptRoot '.env')) {
		if ($line -match '^(\w+)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim() }
	}
	return $values
}

function Start-Site {
	$script:Engine = Find-Compose
	Initialize-Env
	Invoke-Compose up -d db wordpress
	Invoke-Compose --profile tools run --rm -T tools sh /aio-dev/install.sh
	$values = Read-Env
	Write-Host ''
	Write-Host 'Ready.' -ForegroundColor Green
	Write-Host "  Page:      http://localhost:$($values.AIO_PORT)/downloads/"
	Write-Host "  Panel:     http://localhost:$($values.AIO_PORT)/wp-admin/admin.php?page=aio-downloader"
	Write-Host '  User name: admin'
	Write-Host "  Password:  $($values.ADMIN_PASSWORD)"
}

function Stop-Site {
	$script:Engine = Find-Compose
	Initialize-Env
	Invoke-Compose --profile tools --profile test stop
	Write-Host 'Stopped. Nothing was deleted.'
}

function Reset-Site {
	$script:Engine = Find-Compose
	Initialize-Env
	$answer = Read-Host 'This deletes the local site with all its downloads and users. Type yes to go on'
	if ($answer -cne 'yes') { Write-Host 'Nothing was deleted.'; return }
	Invoke-Compose --profile tools --profile test down -v
	Remove-Item (Join-Path $PSScriptRoot '.env')
	Write-Host 'The local site was deleted.'
}

function New-PluginZip {
	if (-not (Test-Tool 'git')) { Stop-WithError "Git is missing. Install it with this command, then run this again:`n  winget install Git.Git" }
	Set-Location (Join-Path $PSScriptRoot '..')
	$header = Get-Content 'aio-downloader/aio-downloader.php' | Select-String '^ \* Version: *(\S+)' | Select-Object -First 1
	$version = $header.Matches[0].Groups[1].Value
	if (git status --porcelain -- aio-downloader) { Write-Host 'NOTE: changes that are not committed yet are not in the zip.' }
	New-Item -ItemType Directory -Force dist | Out-Null
	git archive --format=zip --prefix=aio-downloader/ -o "dist/aio-downloader-$version.zip" HEAD:aio-downloader
	if ($LASTEXITCODE -ne 0) { Stop-WithError 'The zip could not be made. The lines above say why.' }
	Write-Host "Created dist\aio-downloader-$version.zip"
}

switch ($Command) {
	'start' { Start-Site }
	'stop' { Stop-Site }
	'reset' { Reset-Site }
	'zip' { New-PluginZip }
	default { Stop-WithError 'Use: dev\setup.bat [start|stop|reset|zip]' }
}
