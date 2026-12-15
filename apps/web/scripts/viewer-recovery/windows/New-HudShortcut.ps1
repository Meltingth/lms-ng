# Windows PowerShell. Stage a link to an already provisioned display launcher.
# The local installer selects the account, checks ACLs and copies the staged link.
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string] $DisplayDirectory,
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string] $LauncherSha256,
    [Parameter(Mandatory)][string] $IconPath,
    [Parameter(Mandatory)][string] $StagingDirectory
)
$ErrorActionPreference = 'Stop'

function Get-LocalHudPath([string] $Path, [bool] $Directory) {
    if ($Path -notmatch '^[A-Za-z]:\\' -or $Path.Substring(2) -match '[:,"\x00-\x1f]') {
        throw 'Use an absolute local Windows path.'
    }
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -ne $Directory) { throw 'Unexpected file type.' }
    $cursor = $item.FullName
    while ($cursor) {
        if ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Unexpected link in the deployment path.'
        }
        $parent = [IO.Directory]::GetParent($cursor)
        $cursor = if ($parent) { $parent.FullName } else { $null }
    }
    return $item.FullName
}

$display = Get-LocalHudPath $DisplayDirectory $true
$stage = Get-LocalHudPath $StagingDirectory $true
$helper = Get-LocalHudPath (Join-Path $display 'Show-Hud.ps1') $false
$icon = Get-LocalHudPath $IconPath $false
$iconHash = '7E052DAE719F7D418FA815ECC0C446D7E8ECB342026B55420843DF3CC94EB5B4'
if ((Get-FileHash -LiteralPath $helper).Hash -ne $LauncherSha256 -or
    (Get-FileHash -LiteralPath $icon).Hash -ne $iconHash) {
    throw 'Launcher or icon integrity check failed.'
}

$target = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
$command = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File "' + $helper + '"'
$link = Join-Path $stage 'The Whizdom Lift HUD.lnk'
if (Test-Path -LiteralPath $link) { throw 'Existing shortcut left untouched.' }
if (!$PSCmdlet.ShouldProcess($link, 'Stage the HUD shortcut')) { return }

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $target
$shortcut.WorkingDirectory = $display
$shortcut.Arguments = $command
$shortcut.Description = 'Open The Whizdom Lift HUD in Microsoft Edge'
$shortcut.WindowStyle = 7
$shortcut.IconLocation = $icon + ',0'
$shortcut.Save()

$saved = $shell.CreateShortcut($link)
if ($saved.TargetPath -ne $target -or $saved.Arguments -cne $command -or
    $saved.WorkingDirectory -ne $display -or $saved.IconLocation.Replace(', ', ',') -ne ($icon + ',0')) {
    throw 'Shortcut verification failed.'
}
Get-Item -LiteralPath $link
