<#
.SYNOPSIS
    Membuat atau memperbarui shortcut "KuliahKu" di Desktop pengguna saat ini.

.DESCRIPTION
    Shortcut mengarah ke Buka-KuliahKu.ps1 di folder proyek, memakai working directory folder proyek,
    dan memakai ikon KuliahKu. Bila logo yang ada berupa PNG, installer membuat KuliahKu.ico lokal
    dari logo yang sama tanpa mengubah berkas logo ekstensi.
    Installer ini tidak meminta hak administrator dan tidak mengubah execution policy Windows secara permanen.
#>
[CmdletBinding()]
param(
    [switch]$NoDialog
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcherPath = Join-Path $projectRoot 'Buka-KuliahKu.ps1'
$sourcePngPath = Join-Path $projectRoot 'extension\icon-128.png'
$localIconPath = Join-Path $projectRoot 'KuliahKu.ico'

function Show-InstallerMessage {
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

function New-KuliahKuIcoFromPng {
    param(
        [Parameter(Mandatory = $true)][string]$PngPath,
        [Parameter(Mandatory = $true)][string]$IcoPath
    )

    Add-Type -AssemblyName System.Drawing
    $sourceImage = [System.Drawing.Image]::FromFile($PngPath)
    try {
        $sizes = @(16, 32, 48, 64, 128)
        $frames = New-Object System.Collections.Generic.List[byte[]]

        foreach ($size in $sizes) {
            $bitmap = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
            try {
                $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
                try {
                    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
                    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                    $graphics.Clear([System.Drawing.Color]::Transparent)
                    $graphics.DrawImage($sourceImage, 0, 0, $size, $size)
                } finally {
                    $graphics.Dispose()
                }

                $memory = New-Object System.IO.MemoryStream
                try {
                    $bitmap.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
                    $frames.Add($memory.ToArray())
                } finally {
                    $memory.Dispose()
                }
            } finally {
                $bitmap.Dispose()
            }
        }
    } finally {
        $sourceImage.Dispose()
    }

    $fileStream = [System.IO.File]::Open($IcoPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
    try {
        $writer = New-Object System.IO.BinaryWriter($fileStream)
        try {
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]$sizes.Count)

            $offset = 6 + (16 * $sizes.Count)
            for ($index = 0; $index -lt $sizes.Count; $index++) {
                $size = [byte]$sizes[$index]
                $data = $frames[$index]
                $writer.Write($size)
                $writer.Write($size)
                $writer.Write([byte]0)
                $writer.Write([byte]0)
                $writer.Write([uint16]1)
                $writer.Write([uint16]32)
                $writer.Write([uint32]$data.Length)
                $writer.Write([uint32]$offset)
                $offset += $data.Length
            }

            for ($index = 0; $index -lt $frames.Count; $index++) {
                $writer.Write([byte[]]$frames[$index])
            }
        } finally {
            $writer.Dispose()
        }
    } finally {
        try { $fileStream.Dispose() } catch { }
    }
}

try {
    if (-not (Test-Path -LiteralPath $launcherPath -PathType Leaf)) {
        Show-InstallerMessage -IsError -Message "Buka-KuliahKu.ps1 tidak ditemukan di folder proyek: $projectRoot"
        exit 1
    }

    $desktopPath = [Environment]::GetFolderPath('Desktop')
    if ([string]::IsNullOrWhiteSpace($desktopPath)) {
        $desktopPath = Join-Path $env:USERPROFILE 'Desktop'
    }
    if (-not (Test-Path -LiteralPath $desktopPath -PathType Container)) {
        New-Item -ItemType Directory -Path $desktopPath -Force | Out-Null
    }
    $shortcutPath = Join-Path $desktopPath 'KuliahKu.lnk'

    $useIcon = $false
    $iconWarning = ''
    if (Test-Path -LiteralPath $sourcePngPath -PathType Leaf) {
        try {
            New-KuliahKuIcoFromPng -PngPath $sourcePngPath -IcoPath $localIconPath
            if ((Test-Path -LiteralPath $localIconPath -PathType Leaf) -and ((Get-Item -LiteralPath $localIconPath).Length -gt 22)) {
                $useIcon = $true
            }
        } catch {
            $iconWarning = " Ikon lokal gagal dibuat: $($_.Exception.Message)"
        }
    }
    if (-not $useIcon -and (Test-Path -LiteralPath $localIconPath -PathType Leaf)) {
        $useIcon = $true
    }

    $powershellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if (-not (Test-Path -LiteralPath $powershellExe -PathType Leaf)) {
        $powershellExe = 'powershell.exe'
    }

    $arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $launcherPath + '"'

    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $powershellExe
    $shortcut.Arguments = $arguments
    $shortcut.WorkingDirectory = $projectRoot
    $shortcut.Description = 'Buka KuliahKu (Dashboard Tugas Scalsa)'
    $shortcut.WindowStyle = 1
    if ($useIcon) {
        $shortcut.IconLocation = "$localIconPath,0"
    }
    $shortcut.Save()

    $saved = $shell.CreateShortcut($shortcutPath)
    if ($saved.TargetPath -ne $powershellExe) {
        throw 'Shortcut yang tersimpan tidak menunjuk ke PowerShell yang diharapkan.'
    }
    if ($saved.Arguments -notlike "*$launcherPath*") {
        throw 'Shortcut yang tersimpan tidak menunjuk ke Buka-KuliahKu.ps1 di folder proyek.'
    }
    if ($saved.WorkingDirectory -ne $projectRoot) {
        throw 'Shortcut yang tersimpan tidak memakai working directory folder proyek.'
    }

    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shortcut) } catch { }
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($saved) } catch { }
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell) } catch { }

    $doneMessage = "Shortcut KuliahKu sudah dibuat/diperbarui di:`n$shortcutPath`n`nKlik dua kali ikon KuliahKu di Desktop untuk membuka Dashboard."
    if ($iconWarning) {
        $doneMessage += "`n`nCatatan:$iconWarning"
    }
    Show-InstallerMessage -Message $doneMessage
    exit 0
} catch {
    Show-InstallerMessage -IsError -Message "Shortcut KuliahKu gagal dibuat: $($_.Exception.Message)"
    exit 1
}
