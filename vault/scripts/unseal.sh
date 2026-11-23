#!/usr/bin/env bash
# Unseal Vault after every restart / reboot. Each key holder enters their share.
# Shares are read silently and POSTed via stdin to the local API — never passed
# as CLI arguments (those show up in `ps`).
source "$(dirname "$0")/lib.sh"

wait_for_vault
while [[ "$(vault_status_json | jq -r .sealed)" == "true" ]]; do
  progress="$(vault_status_json | jq -r '"\(.progress)/\(.t)"')"
  read_secret "Unseal key share (progress $progress)" SHARE
  printf '{"key":"%s"}' "$SHARE" \
    | curl -sS --fail-with-body --cacert tls/ca.crt -X PUT -d @- https://127.0.0.1:8200/v1/sys/unseal >/dev/null \
    || echo "  share rejected"
  unset SHARE
done
ok "Vault is unsealed"

if [[ -f policy.json ]]; then
  docker compose up -d signing-guard
  ok "signing-guard running"
fi
