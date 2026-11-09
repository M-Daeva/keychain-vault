#!/usr/bin/env bash
# Issue a new AppRole secret_id and (optionally) revoke all previous ones.
# Needs a token with access to auth/approle — e.g. a root token regenerated with
# `vault operator generate-root` (quorum of unseal-key holders), revoked afterwards.
source "$(dirname "$0")/lib.sh"

read_secret "Admin token" TOKEN
v() { vault_as "$TOKEN" "$@"; }

umask 077
v write -f -field=secret_id "auth/approle/role/$ROLE_NAME/secret-id" > out/secret_id.new
ok "new secret_id → out/secret_id.new (deploy it, restart the backend)"

read -r -p "Revoke ALL OTHER secret_ids now (do this after the backend runs on the new one)? [y/N] " yn
if [[ "$yn" =~ ^[Yy]$ ]]; then
  NEW_ACCESSOR="$( { echo "$TOKEN"; printf '{"secret_id":"%s"}' "$(cat out/secret_id.new)"; } \
    | vault_stdin write -format=json "auth/approle/role/$ROLE_NAME/secret-id/lookup" - | jq -r .data.secret_id_accessor )"
  for acc in $(v list -format=json "auth/approle/role/$ROLE_NAME/secret-id" | jq -r '.[]'); do
    [[ "$acc" == "$NEW_ACCESSOR" ]] && continue
    v write "auth/approle/role/$ROLE_NAME/secret-id-accessor/destroy" secret_id_accessor="$acc" >/dev/null
    echo "  revoked $acc"
  done
fi
unset TOKEN
