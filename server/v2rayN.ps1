param([ValidateSet('Locate','Select')] [string]$Action)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$session = (Get-Process -Id $PID).SessionId
$apps = @(Get-Process -Name v2rayN | Where-Object SessionId -eq $session)
if ($apps.Count -ne 1 -or !$apps[0].Path) { throw 'VN_PROCESS' }
$app = $apps[0]
if ($Action -eq 'Locate') {
    @{pid=$app.Id; folder=(Split-Path $app.Path)} | ConvertTo-Json -Compress
    exit
}
if ($app.Id -ne $env:VN_PID -or !$app.MainWindowHandle.ToInt64()) { throw 'VN_WINDOW' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class VNWindow {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr key, IntPtr param);
}
"@
$handle = $app.MainWindowHandle
$root = [Windows.Automation.AutomationElement]::FromHandle($handle)
function Find-Element($parent, $property, $value) {
    $condition = [Windows.Automation.PropertyCondition]::new($property,$value)
    $parent.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
}
function Send-EnterToControl($control) {
    $control.SetFocus()
    Start-Sleep -Milliseconds 120
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    $walker = [Windows.Automation.TreeWalker]::RawViewWalker
    while ($focused -and !$focused.Equals($control)) { $focused = $walker.GetParent($focused) }
    if (!$focused -or [VNWindow]::GetForegroundWindow() -ne $handle) { throw 'VN_FOCUS' }
    if (![VNWindow]::PostMessage($handle,256,[IntPtr]13,[IntPtr]1835009)) { throw 'VN_KEY' }
    [void][VNWindow]::PostMessage($handle,257,[IntPtr]13,[IntPtr](-1071906815))
}
$idProperty = [Windows.Automation.AutomationElement]::AutomationIdProperty
$filter = Find-Element $root $idProperty 'txtServerFilter'
$grid = Find-Element $root $idProperty 'lstProfiles'
if (!$filter -or !$grid -or $grid.Current.IsOffscreen) { throw 'VN_CONTROLS' }
$value = $filter.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
if ($value.Current.Value) { throw 'VN_FILTER_BUSY' }
[void][VNWindow]::SetForegroundWindow($handle)
try {
    $value.SetValue($env:VN_LABEL)
    Start-Sleep -Milliseconds 300
    Send-EnterToControl $filter
    Start-Sleep -Milliseconds 850
    $label = Find-Element $grid ([Windows.Automation.AutomationElement]::NameProperty) $env:VN_LABEL
    if (!$label -or $label.Current.IsOffscreen -or $value.Current.Value -cne $env:VN_LABEL) { throw 'VN_ROW' }
    $cfg = (Get-Content -LiteralPath $env:VN_CONFIG -Raw -Encoding UTF8 | ConvertFrom-Json)
    if ($cfg.IndexId -cne $env:VN_CURRENT -or [string]$cfg.SubIndexId -cne [string]$env:VN_GROUP) { throw 'VN_CHANGED' }
    Send-EnterToControl $grid
    Start-Sleep -Milliseconds 600
} finally {
    if ($value.Current.Value -ceq $env:VN_LABEL) { $value.SetValue('') }
}
