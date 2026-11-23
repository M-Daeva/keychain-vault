#!/usr/bin/env bash
# Kill switch: stop ALL signing immediately.
#   ./scripts/emergency-stop.sh        → stop the guard (backend can't reach Vault at all)
#   ./scripts/emergency-stop.sh seal   → also seal Vault (needs unseal quorum to come back)
# Run it the moment you see an unexpected tx from the worker address.
source "$(dirname "$0")/lib.sh"

docker compose stop signing-guard
ok "signing-guard stopped — no signing path from outside"

if [[ "${1:-}" == "seal" ]]; then
  read_secret "Token with sys/seal permission (root)" TOKEN
  vault_as "$TOKEN" operator seal
  unset TOKEN
  ok "Vault sealed — key material is no longer in memory"
fi
