[CmdletBinding(DefaultParameterSetName = 'Installed')]
param(
    [Parameter(Mandatory = $true, ParameterSetName = 'Installed')]
    [string]$InstallDirectory,
    [Parameter(Mandatory = $true, ParameterSetName = 'SelfTest')]
    [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
# Locale-independent SIDs: LocalSystem, Administrators, Windows TrustedInstaller.
$trusted = @(
    'S-1-5-18',
    'S-1-5-32-544',
    'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
)
# GENERIC_WRITE/ALL, WRITE_DAC/OWNER, DELETE, file/directory write/append,
# extended attributes, delete child and write attributes.
$writeMask = 0x500D0156

function Assert-ProtectedDescriptor($Descriptor, [string]$Label) {
    if ($null -eq $Descriptor.Owner -or $Descriptor.Owner.Value -notin $trusted) {
        throw "Unexpected owner on ${Label}: $($Descriptor.Owner)"
    }
    if ($null -eq $Descriptor.DiscretionaryAcl -or
        -not ($Descriptor.ControlFlags -band [System.Security.AccessControl.ControlFlags]::DiscretionaryAclPresent)) {
        throw "Missing or null DACL on $Label"
    }
    foreach ($ace in $Descriptor.DiscretionaryAcl) {
        if ($ace.AceFlags -band [System.Security.AccessControl.AceFlags]::InheritOnly) {
            continue # Not effective on this object; inspect descendants separately.
        }
        if ($ace -isnot [System.Security.AccessControl.QualifiedAce]) {
            throw "Unexpected DACL entry on $Label"
        }
        # Conservative guard: even a deny ACE elsewhere does not excuse a
        # write grant to a principal outside the trusted machine identities.
        if ($ace.AceQualifier -eq [System.Security.AccessControl.AceQualifier]::AccessAllowed -and
            $ace.SecurityIdentifier.Value -notin $trusted -and ($ace.AccessMask -band $writeMask)) {
            throw "Untrusted write/ownership grant on ${Label}: $($ace.SecurityIdentifier.Value) mask $($ace.AccessMask)"
        }
    }
}

function Assert-ProtectedItem([string]$Path) {
    $entry = Get-Item -LiteralPath $Path -Force
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Unexpected reparse point at $Path"
    }
    $security = Get-Acl -LiteralPath $Path
    $descriptor = [System.Security.AccessControl.RawSecurityDescriptor]::new($security.GetSecurityDescriptorBinaryForm(), 0)
    Assert-ProtectedDescriptor $descriptor $Path
    return $entry
}

if ($SelfTest) {
    $safe = [System.Security.AccessControl.RawSecurityDescriptor]::new('O:BAD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FRFX;;;BU)(A;OICIIO;FA;;;CO)')
    Assert-ProtectedDescriptor $safe 'trusted owners and inherited read/execute'
    foreach ($sddl in @(
        'O:BUD:(A;;FA;;;SY)',                     # untrusted owner
        'O:BAD:(A;;FA;;;SY)(A;;FW;;;BU)',          # write
        'O:BAD:(A;;FA;;;SY)(A;;0x40;;;AU)',        # delete child
        'O:BAD:(A;;FA;;;SY)(A;;WD;;;WD)',          # WRITE_DAC
        'O:BAD:(A;;FA;;;SY)(A;;WO;;;AU)',          # WRITE_OWNER
        'O:BAD:(A;;FA;;;SY)(A;;GA;;;AU)',          # generic all
        'O:BAD:(A;;FA;;;SY)(A;;SD;;;BU)'           # delete
    )) {
        $descriptor = [System.Security.AccessControl.RawSecurityDescriptor]::new($sddl)
        $rejected = $false
        try { Assert-ProtectedDescriptor $descriptor $sddl } catch { $rejected = $true }
        if (-not $rejected) { throw "ACL guard accepted an unsafe descriptor: $sddl" }
    }
    $nullDacl = [System.Security.AccessControl.RawSecurityDescriptor]::new('O:BA')
    $rejected = $false
    try { Assert-ProtectedDescriptor $nullDacl 'missing DACL' } catch { $rejected = $true }
    if (-not $rejected) { throw 'ACL guard accepted a missing DACL' }
    Write-Host 'PASS: machine MSI ACL guard (safe descriptor and eight unsafe descriptors)'
    return
}

$programFiles = if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }
if (-not $programFiles) { throw 'Program Files is unavailable' }
$expected = Join-Path $programFiles 'Open Manuscript Studio'
if ([IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\') -ne [IO.Path]::GetFullPath($expected).TrimEnd('\')) {
    throw "Unexpected machine-wide MSI directory: $InstallDirectory"
}
# Check the immediate parent as well as every installed object. Do not follow
# junctions/symlinks, and never modify the runner's ACLs to make a test pass.
[void](Assert-ProtectedItem $programFiles)
$folder = Assert-ProtectedItem $InstallDirectory
if (-not $folder.PSIsContainer -or -not (Test-Path -LiteralPath (Join-Path $folder.FullName 'open-manuscript-studio.exe') -PathType Leaf)) {
    throw 'Installed Studio executable is missing'
}
$pending = [System.Collections.Generic.Stack[string]]::new()
$pending.Push($folder.FullName)
$count = 1
while ($pending.Count -gt 0) {
    $directory = $pending.Pop()
    foreach ($entry in Get-ChildItem -LiteralPath $directory -Force) {
        $verified = Assert-ProtectedItem $entry.FullName
        $count++
        if ($verified.PSIsContainer) { $pending.Push($verified.FullName) }
    }
}
Write-Host "PASS: protected Program Files parent and $count installed MSI objects"
