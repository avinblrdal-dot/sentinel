#!/bin/sh
# Self-signed certificate for this computer's LAN addresses, so phones on the
# same Wi-Fi can open the sensor page over https (required for the mic).
# Each phone will warn once; accept the warning to continue.
set -e
cd "$(dirname "$0")"
mkdir -p certs
SAN="DNS:localhost,IP:127.0.0.1"
for ip in $(ifconfig 2>/dev/null | awk '/inet / && $2 != "127.0.0.1" {print $2}'); do SAN="$SAN,IP:$ip"; done
openssl req -x509 -newkey rsa:2048 -nodes -days 30 \
  -keyout certs/key.pem -out certs/cert.pem \
  -subj "/CN=Sentinel relay" -addext "subjectAltName=$SAN"
echo "Wrote certs/ for: $SAN"
