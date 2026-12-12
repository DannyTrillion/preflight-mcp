#!/bin/sh
# Started by the box entrypoint once the app is unpacked in /app (see deploy-boxlite.sh).
cd /app
export NODE_ENV=production HOST=0.0.0.0 PORT=3000 PREFLIGHT_DATA_DIR=/app/data/reports
[ -f /app/.env ] && set -a && . /app/.env && set +a
exec node dist/src/index.js --http
