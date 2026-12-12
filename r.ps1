# r.ps1: vm.ps1 with retries when the link to Google drops.  r.ps1 put|get|run|cmd <target> [extra]
# After 'put', check that the output says 100%: a missing local file also ends quietly after the retries.
param([string]$Mode, [string]$Target, [string]$Extra = '')
$vm = Join-Path $PSScriptRoot 'vm.ps1'
for ($i = 1; $i -le 6; $i++) {
  $out = & $vm $Mode $Target $Extra 2>&1 | Out-String
  if ($out -notmatch 'gcloud crashed|ConnectionError|getaddrinfo|Connection timed out|exited with return code \[(1|255)\]|Failed to connect') { Write-Output $out; exit 0 }
  Write-Output "(retry ${i} - link problem)"; Start-Sleep -Seconds (10 * $i)
}
Write-Output $out; exit 1
