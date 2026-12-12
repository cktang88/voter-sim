#!/usr/bin/env bash
# Build for static hosts that only serve common web file types: adds base64 text copies of the .bin data.
set -euo pipefail
npx vite build
for f in dist/data/*.bin; do base64 -w0 "$f" > "${f%.bin}.b64.txt"; rm "$f"; done
ls -la dist/data
