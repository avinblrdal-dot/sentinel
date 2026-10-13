#!/bin/sh
# Give phones a real https:// address with no certificate warning, using a
# free Cloudflare quick tunnel (no account needed). Starts the relay too.
#
# The printed https://<random>.trycloudflare.com address is reachable by
# anyone who knows it. The household code is the only thing protecting the
# family view, so use a code nobody would guess, and stop the tunnel (Ctrl-C)
# when you are done.
set -e
cd "$(dirname "$0")/.."
command -v cloudflared >/dev/null || { echo "Install it first: brew install cloudflared"; exit 1; }

if [ -f server/certs/cert.pem ]; then PORT=8443; ORIGIN="https://localhost:$PORT"; EXTRA="--no-tls-verify"
else PORT=8080; ORIGIN="http://localhost:$PORT"; EXTRA=""; fi

node server/index.mjs &
RELAY=$!
trap 'kill $RELAY 2>/dev/null' EXIT INT TERM
sleep 1
echo ""
echo "Starting tunnel... look for the https://....trycloudflare.com line below."
echo "  sensor phone:  <that address>/"
echo "  family phone:  <that address>/family"
echo ""
cloudflared tunnel --no-autoupdate --url "$ORIGIN" $EXTRA
