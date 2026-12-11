# Store the DeepSeek API key for Ask Vipers AI in Google Secret Manager (project vipers-hospital-demo2).
# Opens a small window: paste the key with Ctrl+V (it shows as dots), click Save. The key goes straight to
# Secret Manager through gcloud; it is not written to any file or shown on screen.
#   powershell -ExecutionPolicy Bypass -File .\set-ai-key.ps1
$Project = if ($env:VIPERS_PROJECT) { $env:VIPERS_PROJECT } else { 'vipers-hospital-demo2' }
$Secret  = 'deepseek-api-key'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = 'VIPERS HOSPITAL - DeepSeek API key'
$form.Size = New-Object System.Drawing.Size(460, 190)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false; $form.MinimizeBox = $false; $form.TopMost = $true

$label = New-Object System.Windows.Forms.Label
$label.Text = 'Paste the DeepSeek API key here (Ctrl+V), then click Save:'
$label.Location = New-Object System.Drawing.Point(15, 15); $label.Size = New-Object System.Drawing.Size(420, 20)
$form.Controls.Add($label)

$box = New-Object System.Windows.Forms.TextBox
$box.Location = New-Object System.Drawing.Point(15, 42); $box.Size = New-Object System.Drawing.Size(415, 24)
$box.UseSystemPasswordChar = $true
$form.Controls.Add($box)

$show = New-Object System.Windows.Forms.CheckBox
$show.Text = 'Show key'; $show.Location = New-Object System.Drawing.Point(15, 74); $show.Size = New-Object System.Drawing.Size(120, 22)
$show.Add_CheckedChanged({ $box.UseSystemPasswordChar = -not $show.Checked })
$form.Controls.Add($show)

$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'Save'; $ok.Location = New-Object System.Drawing.Point(254, 108); $ok.Size = New-Object System.Drawing.Size(85, 28)
$ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
$form.AcceptButton = $ok; $form.Controls.Add($ok)

$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'; $cancel.Location = New-Object System.Drawing.Point(345, 108); $cancel.Size = New-Object System.Drawing.Size(85, 28)
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.CancelButton = $cancel; $form.Controls.Add($cancel)

$form.Add_Shown({ $form.Activate(); $box.Focus() })
$result = $form.ShowDialog()
$key = ($box.Text -replace '\s', '')
$form.Dispose()

if ($result -ne [System.Windows.Forms.DialogResult]::OK) { Write-Host 'Cancelled - nothing was changed.'; exit 1 }
if ($key -notmatch '^sk-[A-Za-z0-9_-]{16,}$') {
  Write-Host 'That does not look like a DeepSeek API key (they start with "sk-"). Nothing was changed. Copy the key again and rerun.' -ForegroundColor Yellow
  exit 1
}

# 1. the versions that work today (kept until the new key is proven to work)
$old = @(gcloud secrets versions list $Secret --project=$Project --filter='state=ENABLED' --format='value(name)' 2>$null | Where-Object { $_ })
# 2. add the new key as a new version
$out = $key | gcloud secrets versions add $Secret --project=$Project --data-file=- --format='value(name)' 2>&1
if ($LASTEXITCODE -ne 0) { Write-Host 'Saving the key failed (check your internet connection and run this again). Nothing was changed.' -ForegroundColor Red; exit 1 }
$new = (($out | Select-Object -Last 1) -split '/')[-1]
Write-Host "Saved as version $new."
# 3. prove the new key works before retiring anything: DeepSeek's model list (no tokens used)
$works = $false
try { $r = Invoke-WebRequest -Uri 'https://api.deepseek.com/models' -Headers @{ Authorization = "Bearer $key" } -UseBasicParsing -TimeoutSec 30; $works = ($r.StatusCode -eq 200) } catch { $works = $false }
Remove-Variable key
if (-not $works) {
  gcloud secrets versions disable $new --secret=$Secret --project=$Project --quiet 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host "DeepSeek did not accept this key: version $new was switched off and the key in use is unchanged." -ForegroundColor Yellow }
  else { Write-Host "DeepSeek did not accept this key, and switching version $new off FAILED - tell Claude." -ForegroundColor Red }
  exit 1
}
Write-Host 'DeepSeek accepted the new key.' -ForegroundColor Green
# 4. retire the older versions by DISABLING them (reversible: 'gcloud secrets versions enable N' brings one back)
foreach ($v in $old) {
  if ($v -eq $new) { continue }
  gcloud secrets versions disable $v --secret=$Secret --project=$Project --quiet 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host "Old version $v switched off (kept for rollback)." } else { Write-Host "Could not switch off old version $v - tell Claude." -ForegroundColor Yellow }
}
Write-Host "Done. The new key works and is in use (the server picks it up within the hour, or at once after a restart). Tell Claude it is saved."
