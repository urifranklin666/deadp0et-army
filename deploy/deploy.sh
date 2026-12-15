#!/usr/bin/env bash
# deploy.sh [--fast]   test, build, and put the preview (port 8803) and the back office (port 8805) up on the private network
set -euo pipefail; cd "$(dirname "$0")/.."
[ "${1:-}" = --fast ] || flock /tmp/deadp0et-test.lock npm test >tmp/test.log 2>&1 || { tail -40 tmp/test.log; exit 1; }
npm run build >/dev/null 2>&1
sudo rsync -a --delete server package.json package-lock.json node_modules /opt/deadp0et/ --exclude node_modules/.vite --chown=root:root; sudo npm prune --omit=dev --prefix /opt/deadp0et >/dev/null 2>&1; sudo chmod -R go+rX /opt/deadp0et
sudo systemctl restart deadp0et
put() { local B=/srv/www/$1 R; R=$B/releases/$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$B/releases"; cp -r "$2" "$R"; chmod -R a+rX "$R"; ln -sfn "$R" "$B/.next"; mv -Tf "$B/.next" "$B/current"; ls -1dt "$B"/releases/*/ | tail -n +4 | xargs -r rm -rf; }
put deadp0et-preview dist; put deadp0et-admin dist-admin
for i in $(seq 40); do curl -fs localhost:8804/api/health >/dev/null && break; sleep .25; done; curl -fs localhost:8804/api/health; echo
