param([Parameter(Mandatory = $true)][long]$WindowHandle)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$window = [IntPtr]::new($WindowHandle)
$root = [System.Windows.Automation.AutomationElement]::FromHandle($window)
$deadline = [DateTime]::UtcNow.AddSeconds(18)
$otherHeading = $false
do {
    $controls = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($control in $controls) {
        try { $current = $control.Current } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
        if ($current.Name -like '*Üdvözöljük*') {
            Write-Host 'Verified the Hungarian greeting in the installed WebView2 window.'
            exit 0
        }
        if ($current.AutomationId -eq 'login-title' -and $current.Name) {
            $otherHeading = $true
        }
    }
    Start-Sleep -Milliseconds 500
} while ([DateTime]::UtcNow -lt $deadline)
if ($otherHeading) { throw 'The installed login heading is not in Hungarian.' }
Write-Host '::warning::No installed login heading was accessible through Windows UI Automation.'
