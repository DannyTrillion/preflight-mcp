#!/bin/sh
# Deploy Preflight (web UI + /mcp) to BoxLite Cloud and print its public HTTPS URL.
#
# Needs: the boxlite CLI (curl -fsSL https://sh.boxlite.ai | sh), BOXLITE_API_KEY and
# BOXLITE_REST_URL in the environment, and a local .env holding SANDCOVERY_API_KEY.
# The .env is copied into the box only; it is never part of the repo or the command line.
#
#   sh scripts/deploy-boxlite.sh          # first deploy
#   sh scripts/deploy-boxlite.sh update   # push the current commit to the same box
set -eu
cd "$(dirname "$0")/.."
BOX=${BOX:-preflight}
# BoxLite credentials may live in .env.boxlite (gitignored, never copied into the box).
[ -f .env.boxlite ] && set -a && . ./.env.boxlite && set +a
: "${BOXLITE_API_KEY:?set BOXLITE_API_KEY}"
export BOXLITE_REST_URL=${BOXLITE_REST_URL:-https://api.boxlite.ai}
[ -f .env ] || { echo "missing .env with SANDCOVERY_API_KEY" >&2; exit 1; }

TGZ=$(mktemp -t preflight).tgz
git archive --format=tar.gz -o "$TGZ" HEAD

if [ "${1:-}" != "update" ]; then
  # The entrypoint waits for /app/boot.sh, which is put in place after the build below.
  boxlite create --name "$BOX" --auto-stop 0 --auto-delete 0 --inbound enabled \
    --entrypoint sh node:22-alpine -- \
    -c 'while [ ! -f /app/boot.sh ]; do sleep 2; done; exec sh /app/boot.sh'
  boxlite start "$BOX"
fi

boxlite cp "$TGZ" "$BOX:/workspace/preflight.tgz"
boxlite cp .env "$BOX:/workspace/preflight.env"
boxlite exec "$BOX" -- sh -c '
  set -e
  mkdir -p /app/data/reports
  rm -rf /app/src /app/web /app/dist
  tar xzf /workspace/preflight.tgz -C /app
  mv /workspace/preflight.env /app/.env && chmod 600 /app/.env
  rm /workspace/preflight.tgz
  cd /app && npm ci --no-audit --no-fund && npm run build
  cp scripts/boot.sh /app/boot.sh
'
rm -f "$TGZ"
# The server is the box init process: restart the box to load the new build.
if [ "${1:-}" = "update" ]; then boxlite restart "$BOX" || { boxlite stop "$BOX"; boxlite start "$BOX"; }; fi
boxlite network tunnel "$BOX" 3000
