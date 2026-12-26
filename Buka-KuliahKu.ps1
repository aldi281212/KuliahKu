<#
.SYNOPSIS
    Launcher satu klik untuk KuliahKu (backend lokal + frontend Vite + Dashboard di browser).

.DESCRIPTION
    Menyalakan "npm.cmd run dev" di jendela PowerShell terpisah bila KuliahKu belum berjalan,
    menunggu backend (http://127.0.0.1:3001/api/health) dan frontend (http://127.0.0.1:5173/)
    siap, lalu membuka Dashboard di Chrome atau browser bawaan Windows.
    Script ini tidak membaca atau mengubah berkas data lokal KuliahKu.
#>
[CmdletBinding()]
param(
    [switch]$ServerWindow,
    [switch]$NoDialog,
    [switch]$NoBrowser,
    [int]$TimeoutSeconds = 30
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$scriptPath = $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptPath

function Show-KuliahKuMessage {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [switch]$IsError
    )

    if ($NoDialog) {
        if ($IsError) {
            [Console]::Error.WriteLine($Message)
        } else {
            Write-Host $Message
        }
        return
    }

    try {
        Add-Type -AssemblyName System.Windows.Forms
        if ($IsError) {
            $icon = [System.Windows.Forms.MessageBoxIcon]::Warning
        } else {
            $icon = [System.Windows.Forms.MessageBoxIcon]::Information
        }
        [void][System.Windows.Forms.MessageBox]::Show(
            $Message,
            'KuliahKu',
            [System.Windows.Forms.MessageBoxButtons]::OK,
            $icon
        )
    } catch {
        if ($IsError) {
            [Console]::Error.WriteLine($Message)
        } else {
            Write-Host $Message
        }
    }
}

# Mode jendela server: dijalankan oleh launcher di jendela PowerShell terpisah yang terlihat.
if ($ServerWindow) {
    $serverTitle = "KuliahKu Server $([char]0x2014) jangan ditutup saat aplikasi dipakai"
    try { $Host.UI.RawUI.WindowTitle = $serverTitle } catch { }
    try { Set-Location -LiteralPath $projectRoot } catch { }

    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $nodeCmd -or -not $npmCmd) {
        Write-Host 'KuliahKu tidak dapat dijalankan karena Node.js/npm tidak ditemukan.'
        Write-Host 'Pasang Node.js terlebih dahulu, lalu buka lagi KuliahKu.'
        if (-not $NoDialog) {
            [void](Read-Host 'Tekan Enter untuk menutup jendela ini')
        }
        exit 3
    }

    $cmdExe = $env:ComSpec
    if (-not $cmdExe) { $cmdExe = 'cmd.exe' }
    $npmArguments = '/d /s /c ""' + $npmCmd.Source + '" run dev"'

    Write-Host 'Menjalankan KuliahKu (backend lokal + frontend Vite)...'
    Write-Host 'Tutup jendela ini atau tekan Ctrl+C untuk menghentikan KuliahKu.'
    Write-Host ''

    $npmProcess = $null
    try {
        $npmProcess = Start-Process -FilePath $cmdExe -ArgumentList $npmArguments -WorkingDirectory $projectRoot -NoNewWindow -PassThru
    } catch {
        Write-Host "Gagal menjalankan npm.cmd run dev: $($_.Exception.Message)"
    }

    if ($null -eq $npmProcess) {
        if (-not $NoDialog) {
            [void](Read-Host 'Tekan Enter untuk menutup jendela ini')
        }
        exit 1
    }

    # npm mengganti judul konsol menjadi "npm run dev"; pertahankan judul jendela server KuliahKu.
    while (-not $npmProcess.HasExited) {
        try { $Host.UI.RawUI.WindowTitle = $serverTitle } catch { }
        try { [void]$npmProcess.WaitForExit(300) } catch { Start-Sleep -Milliseconds 300 }
    }
    $serverExit = $npmProcess.ExitCode
    try { $Host.UI.RawUI.WindowTitle = $serverTitle } catch { }

    if ($serverExit -ne 0) {
        Write-Host ''
        Write-Host "KuliahKu Server berhenti dengan kode $serverExit."
        if (-not $NoDialog) {
            [void](Read-Host 'Tekan Enter untuk menutup jendela ini')
        }
    }
    exit $serverExit
}

function Invoke-SimpleLocalGet {
    param(
        [Parameter(Mandatory = $true)][string]$Url,
        [int]$TimeoutMs = 1200
    )

    $result = [pscustomobject]@{
        Ok = $false
        StatusCode = 0
        Body = ''
    }

    try {
        $request = [System.Net.HttpWebRequest]::Create($Url)
        $request.Method = 'GET'
        $request.Proxy = $null
        $request.Timeout = $TimeoutMs
        $request.ReadWriteTimeout = $TimeoutMs
        $request.AllowAutoRedirect = $false
        $request.KeepAlive = $false
        $response = $request.GetResponse()
        try {
            $result.StatusCode = [int]$response.StatusCode
            $stream = $response.GetResponseStream()
            $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
            try {
                $result.Body = $reader.ReadToEnd()
            } finally {
                $reader.Dispose()
            }
            $result.Ok = $true
        } finally {
            $response.Close()
        }
    } catch [System.Net.WebException] {
        $webError = $_.Exception
        if ($webError.Response -ne $null) {
            try { $result.StatusCode = [int]$webError.Response.StatusCode } catch { }
            try { $webError.Response.Close() } catch { }
        }
    } catch {
        # Koneksi ditolak/timeout dianggap belum siap.
    }

    return $result
}

function Test-KuliahKuBackend {
    param([int]$TimeoutMs = 1200)

    $response = Invoke-SimpleLocalGet -Url 'http://127.0.0.1:3001/api/health' -TimeoutMs $TimeoutMs
    if (-not $response.Ok -or $response.StatusCode -ne 200) { return $false }
    try {
        $payload = $response.Body | ConvertFrom-Json
        if ($payload.ok -eq $true -and $payload.service -eq 'kuliahku-local-proxy') {
            return $true
        }
    } catch { }
    return $false
}

function Test-KuliahKuFrontend {
    param([int]$TimeoutMs = 1200)

    $response = Invoke-SimpleLocalGet -Url 'http://127.0.0.1:5173/' -TimeoutMs $TimeoutMs
    if (-not $response.Ok -or $response.StatusCode -ne 200) { return $false }
    if ($response.Body -match 'KuliahKu' -and $response.Body -match 'src/main\.jsx') {
        return $true
    }
    return $false
}

function Test-LocalPortOpen {
    param(
        [Parameter(Mandatory = $true)][int]$Port,
        [int]$TimeoutMs = 350
    )

    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
            return $false
        }
        $client.EndConnect($async)
        return $true
    } catch {
        return $false
    } finally {
        try { $client.Close() } catch { }
    }
}

function Get-ChromeExecutable {
    $candidates = New-Object System.Collections.ArrayList

    if ($env:LOCALAPPDATA) {
        [void]$candidates.Add((Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'))
    }
    $programFiles = [Environment]::GetEnvironmentVariable('ProgramFiles')
    if ($programFiles) {
        [void]$candidates.Add((Join-Path $programFiles 'Google\Chrome\Application\chrome.exe'))
    }
    $programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    if ($programFilesX86) {
        [void]$candidates.Add((Join-Path $programFilesX86 'Google\Chrome\Application\chrome.exe'))
    }

    $registryPaths = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe'
    )
    foreach ($registryPath in $registryPaths) {
        try {
            $value = Get-ItemPropertyValue -LiteralPath $registryPath -Name '(default)' -ErrorAction Stop
            if ($value -and $value.Trim()) {
                [void]$candidates.Add($value.Trim().Trim('"'))
            }
        } catch { }
    }

    try {
        $chromeCommand = Get-Command chrome.exe -ErrorAction SilentlyContinue
        if ($chromeCommand -and $chromeCommand.Source) {
            [void]$candidates.Add($chromeCommand.Source)
        }
    } catch { }

    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }
    return $null
}

function Open-KuliahKuDashboard {
    $url = 'http://127.0.0.1:5173/'
    $chrome = Get-ChromeExecutable
    if ($chrome) {
        try {
            Start-Process -FilePath $chrome -ArgumentList $url
            return
        } catch { }
    }

    try {
        Start-Process -FilePath $url
    } catch {
        Show-KuliahKuMessage -IsError -Message "Dashboard KuliahKu sudah siap di $url, tetapi browser gagal dibuka. Buka alamat tersebut secara manual."
    }
}

function Get-LauncherMutexName {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $normalized = $projectRoot.TrimEnd('\').ToLowerInvariant()
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($normalized)
        $hash = $sha.ComputeHash($bytes)
        $hex = -join ($hash[0..7] | ForEach-Object { $_.ToString('x2') })
        return "Local\KuliahKuLauncher_$hex"
    } finally {
        $sha.Dispose()
    }
}

function Invoke-KuliahKuLauncher {
    Write-Host 'KuliahKu: memeriksa status backend dan frontend...'

    $backendReady = Test-KuliahKuBackend
    $frontendReady = Test-KuliahKuFrontend

    if ($backendReady -and $frontendReady) {
        Write-Host 'KuliahKu sudah berjalan. Membuka Dashboard tanpa menyalakan server baru.'
        if (-not $NoBrowser) { Open-KuliahKuDashboard }
        return 0
    }

    $backendPortOpen = Test-LocalPortOpen -Port 3001
    $frontendPortOpen = Test-LocalPortOpen -Port 5173

    # Beri kesempatan singkat bila salah satu layanan KuliahKu sedang selesai memuat.
    if (($backendPortOpen -and -not $backendReady) -or ($frontendPortOpen -and -not $frontendReady)) {
        $graceWatch = [System.Diagnostics.Stopwatch]::StartNew()
        while ($graceWatch.ElapsedMilliseconds -lt 2000) {
            Start-Sleep -Milliseconds 250
            if ($backendPortOpen -and -not $backendReady) { $backendReady = Test-KuliahKuBackend -TimeoutMs 800 }
            if ($frontendPortOpen -and -not $frontendReady) { $frontendReady = Test-KuliahKuFrontend -TimeoutMs 800 }
            if (($backendReady -or -not $backendPortOpen) -and ($frontendReady -or -not $frontendPortOpen)) { break }
        }
        if ($backendReady -and $frontendReady) {
            Write-Host 'KuliahKu sudah berjalan. Membuka Dashboard tanpa menyalakan server baru.'
            if (-not $NoBrowser) { Open-KuliahKuDashboard }
            return 0
        }
    }

    $foreignPorts = New-Object System.Collections.ArrayList
    if ($backendPortOpen -and -not $backendReady) { [void]$foreignPorts.Add('3001') }
    if ($frontendPortOpen -and -not $frontendReady) { [void]$foreignPorts.Add('5173') }

    if ($foreignPorts.Count -gt 0) {
        if ($foreignPorts.Count -eq 1) {
            $portText = "port $($foreignPorts[0])"
        } else {
            $portText = "port $($foreignPorts -join ' dan ')"
        }
        Show-KuliahKuMessage -IsError -Message "KuliahKu tidak dapat dibuka karena $portText sedang dipakai aplikasi lain. Tutup aplikasi tersebut, lalu coba lagi. KuliahKu tidak menghentikan aplikasi lain itu."
        return 2
    }

    if ($backendReady -and -not $frontendReady) {
        Show-KuliahKuMessage -IsError -Message 'Backend KuliahKu sudah berjalan, tetapi frontend belum siap. Tutup jendela KuliahKu Server yang lama, lalu buka KuliahKu lagi.'
        return 2
    }

    if ($frontendReady -and -not $backendReady) {
        Show-KuliahKuMessage -IsError -Message 'Frontend KuliahKu sudah berjalan, tetapi backend belum siap. Tutup jendela KuliahKu Server yang lama, lalu buka KuliahKu lagi.'
        return 2
    }

    $missing = New-Object System.Collections.ArrayList
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { [void]$missing.Add('Node.js') }
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { [void]$missing.Add('npm') }

    if ($missing.Count -gt 0) {
        $missingText = $missing -join ' dan '
        Show-KuliahKuMessage -IsError -Message "KuliahKu tidak dapat dijalankan karena $missingText tidak ditemukan. Pasang Node.js terlebih dahulu, lalu buka KuliahKu lagi."
        return 3
    }

    $nodeModules = Join-Path $projectRoot 'node_modules'
    if (-not (Test-Path -LiteralPath $nodeModules -PathType Container)) {
        Show-KuliahKuMessage -IsError -Message "KuliahKu belum dapat dijalankan karena folder node_modules belum ada. Jalankan 'npm.cmd install' di folder proyek terlebih dahulu, lalu buka KuliahKu lagi."
        return 4
    }

    $powershellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if (-not (Test-Path -LiteralPath $powershellExe -PathType Leaf)) {
        $powershellExe = 'powershell.exe'
    }

    $quotedScriptPath = '"' + $scriptPath + '"'
    $argumentList = "-NoProfile -ExecutionPolicy Bypass -File $quotedScriptPath -ServerWindow"

    Write-Host 'Menyalakan jendela KuliahKu Server...'
    $serverProcess = $null
    try {
        $serverProcess = Start-Process -FilePath $powershellExe -ArgumentList $argumentList -WorkingDirectory $projectRoot -WindowStyle Normal -PassThru
    } catch {
        Show-KuliahKuMessage -IsError -Message "Jendela server KuliahKu gagal dibuka: $($_.Exception.Message)"
        return 5
    }

    $ready = $false
    $exitedEarly = $false
    $watch = [System.Diagnostics.Stopwatch]::StartNew()

    while ($watch.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        $backendReady = Test-KuliahKuBackend -TimeoutMs 700
        $frontendReady = Test-KuliahKuFrontend -TimeoutMs 700
        if ($backendReady -and $frontendReady) {
            $ready = $true
            break
        }
        if ($serverProcess -ne $null -and $serverProcess.HasExited) {
            $exitedEarly = $true
            break
        }
        Start-Sleep -Milliseconds 300
    }

    if (-not $ready) {
        if ($exitedEarly) {
            Show-KuliahKuMessage -IsError -Message 'Jendela server KuliahKu berhenti sebelum aplikasi siap. Periksa pesan kesalahan di jendela KuliahKu Server, lalu coba lagi.'
        } else {
            Show-KuliahKuMessage -IsError -Message "KuliahKu belum siap dalam $TimeoutSeconds detik. Periksa jendela KuliahKu Server, lalu coba lagi."
        }
        return 6
    }

    Write-Host 'KuliahKu siap. Membuka Dashboard...'
    if (-not $NoBrowser) { Open-KuliahKuDashboard }
    return 0
}

$mutexName = Get-LauncherMutexName
$launcherMutex = New-Object System.Threading.Mutex($false, $mutexName)
$lockTaken = $false
$exitCode = 1

try {
    try {
        $lockTaken = $launcherMutex.WaitOne(($TimeoutSeconds + 10) * 1000)
    } catch [System.Threading.AbandonedMutexException] {
        $lockTaken = $true
    }

    if (-not $lockTaken) {
        Show-KuliahKuMessage -IsError -Message 'Launcher KuliahKu lain masih menyiapkan aplikasi. Tunggu sebentar, lalu coba lagi.'
        $exitCode = 1
    } else {
        try {
            $exitCode = Invoke-KuliahKuLauncher
        } catch {
            Show-KuliahKuMessage -IsError -Message "KuliahKu gagal dijalankan: $($_.Exception.Message)"
            $exitCode = 1
        }
    }
} finally {
    if ($lockTaken) {
        try { $launcherMutex.ReleaseMutex() } catch { }
    }
    try { $launcherMutex.Dispose() } catch { }
}

exit $exitCode
