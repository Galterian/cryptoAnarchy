# Lets a phone on the same Wi-Fi dial the desktop's Radicle node, which runs in WSL behind NAT (172.x): forward Windows
# port 8776 to WSL's current address, open it in the firewall (private networks only), and print the address to put in
# the desktop's Door (CA_RADICLE_ADDRS). WSL's address changes on every reboot / `wsl --shutdown`: run it again then.
#
#   Run as Administrator:  powershell -ExecutionPolicy Bypass -File tools\windows\radicle-portproxy.ps1
#   Undo:                  ... -File tools\windows\radicle-portproxy.ps1 -Remove
param([switch]$Remove, [int]$Port = 8776, [string]$Distro = 'Ubuntu')
$ErrorActionPreference = 'Stop'
$rule = "cryptoAnarchy Radicle $Port"

netsh interface portproxy delete v4tov4 listenport=$Port listenaddress=0.0.0.0 2>$null | Out-Null
if ($Remove) {
  Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Write-Host "removed the forward and the firewall rule for port $Port"
  exit 0
}

$wsl = ((wsl.exe -d $Distro -- hostname -I) -split '\s+' | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' })[0]
if (-not $wsl) { throw "no IPv4 address from WSL ($Distro)" }
netsh interface portproxy add v4tov4 listenport=$Port listenaddress=0.0.0.0 connectport=$Port connectaddress=$wsl | Out-Null
if (-not (Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $rule -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
}
$lan = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' }).IPv4Address.IPAddress -join ','
netsh interface portproxy show v4tov4
Write-Host "Windows :$Port -> WSL $wsl`:$Port (firewall: private networks)"
Write-Host "start ca serve with:  CA_RADICLE_ADDRS=$lan"
