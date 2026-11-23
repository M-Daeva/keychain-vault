#!/usr/bin/env bash
# Start Vault, initialise it (first run only) and unseal it.
#
# Init prints the unseal key shares and the initial root token ONCE. They are
# never written to disk by this script. Give each share to a different person /
# offline location: any UNSEAL_THRESHOLD of them can unseal Vault or mint a new
# root token, and no single person can do either alone.
source "$(dirname "$0")/lib.sh"

[[ -f tls/vault/server.crt ]] || die "run 01-gen-tls.sh first"

# The guard can't start until policy.json exists (created by 03-configure.sh)
info "starting Vault"
docker compose up -d vault
wait_for_vault

if [[ "$(vault_status_json | jq -r .initialized)" != "true" ]]; then
  info "initialising Vault ($UNSEAL_SHARES shares, threshold $UNSEAL_THRESHOLD)"
  INIT="$(vault_noauth operator init -key-shares="$UNSEAL_SHARES" -key-threshold="$UNSEAL_THRESHOLD" -format=json)"

  clear || true
  echo "════════════════════════════════════════════════════════════════════"
  echo " WRITE THESE DOWN NOW. They are shown once and not stored anywhere."
  echo "════════════════════════════════════════════════════════════════════"
  jq -r '.unseal_keys_b64 | to_entries[] | "  Unseal key \(.key + 1): \(.value)"' <<<"$INIT"
  echo
  echo "  Initial root token: $(jq -r .root_token <<<"$INIT")"
  echo "  (used once by 03-configure.sh, then revoked)"
  echo "════════════════════════════════════════════════════════════════════"
  unset INIT
  read -r -p "Type 'saved' once every share is stored safely: " ack
  [[ "$ack" == "saved" ]] || die "aborting; re-run init by wiping data/vault if you lost the keys"
  clear || true
fi

exec "$(dirname "$0")/unseal.sh"
