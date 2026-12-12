# Put this folder's committed version on the demo server. The server does the work (see scripts/update.sh), so a dropped
# line does no harm: run ".\update.ps1 status" again later.
#   .\update.ps1            # push the current branch to GitHub, then update the server to it
#   .\update.ps1 status     # where it stands
#   .\update.ps1 back       # put the previous version back
param([string]$What = '')
$r = Join-Path $PSScriptRoot 'r.ps1'
if ($What -in 'status', 'back') { & $r cmd "sudo vipers-update $What; true"; if ($What -eq 'status') { exit } }
else {
  if (git -C $PSScriptRoot status --porcelain) { 'There are changes that are not committed. Commit them first.'; exit 1 }
  $branch = git -C $PSScriptRoot rev-parse --abbrev-ref HEAD; $sha = git -C $PSScriptRoot rev-parse HEAD
  git -C $PSScriptRoot push -q origin $branch
  if ("$(git -C $PSScriptRoot ls-remote origin "refs/heads/$branch")" -notlike "$sha*") { 'GitHub does not have this version yet (connection?). Try again.'; exit 1 }
  & $r cmd "sudo vipers-update $sha; true"
}
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep 20
  $s = (& $r cmd 'sudo vipers-update status 3; true') | Out-String
  if ($s -match 'last update: (OK|ROLLED BACK|FAILED|REFUSED)' -and $s -notmatch 'still running') { $s; exit }
}
'Still running. Look again later: .\update.ps1 status'
