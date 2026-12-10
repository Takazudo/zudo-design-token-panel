#!/usr/bin/env bash
set -euo pipefail

# New versions and aliases can take a few seconds to propagate.
origin=${1:?Expected the verified demo origin}
[[ $origin == https://* && $origin != */ ]]
for attempt in {1..12}; do
  home=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$origin/" || true)
  missing=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$origin/__zdtp_deploy_smoke_missing__/" || true)
  if [[ $home == 200 && $missing == 404 ]]; then
    printf 'Demo smoke %s: home 200, missing 404\n' "$origin"
    exit 0
  fi
  if [[ $attempt -lt 12 ]]; then sleep 5; fi
done
printf 'Unexpected demo responses at %s: home=%s missing=%s\n' "$origin" "$home" "$missing" >&2
exit 1
