#!/usr/bin/env bash
# One-time configuration with the initial root token:
#   1. file audit log (Vault refuses requests if it can't write it → fail closed)
#   2. transit engine + non-exportable ed25519 key  (the key is generated INSIDE Vault)
#   3. least-privilege policy + AppRole bound to the backend IP
#   4. role_id / secret_id files for the backend, policy.json for the guard
#   5. revoke the root token
source "$(dirname "$0")/lib.sh"

[[ "$(vault_status_json | jq -r .sealed)" == "false" ]] || die "Vault is sealed — run ./scripts/unseal.sh"
read_secret "Root token" ROOT
v() { vault_as "$ROOT" "$@"; }
v token lookup >/dev/null || die "invalid root token"

# --- 1. audit -----------------------------------------------------------------
if ! v audit list -format=json 2>/dev/null | jq -e 'has("file/")' >/dev/null; then
  v audit enable file file_path=/vault/logs/audit.log >/dev/null
  ok "audit log → data/logs/audit.log"
fi

# --- 2. transit key -----------------------------------------------------------
if ! v secrets list -format=json | jq -e 'has("transit/")' >/dev/null; then
  v secrets enable transit >/dev/null   # keychain expects the mount at transit/
  ok "transit engine enabled"
fi
if ! v read "transit/keys/$KEY_NAME" >/dev/null 2>&1; then
  v write -f "transit/keys/$KEY_NAME" type=ed25519 exportable=false allow_plaintext_backup=false >/dev/null
  ok "created ed25519 key '$KEY_NAME' (non-exportable)"
fi
v write "transit/keys/$KEY_NAME/config" deletion_allowed=false >/dev/null

PUB_B64="$(v read -format=json "transit/keys/$KEY_NAME" | jq -r '.data.keys[(.data.latest_version|tostring)].public_key')"
PUBKEY="$(b64_to_base58 "$PUB_B64")"
ok "Solana address: $PUBKEY"

# --- 3. policy + AppRole ------------------------------------------------------
{ echo "$ROOT"; sed "s/__KEY_NAME__/$KEY_NAME/g" policies/oracle-signer.hcl.tpl; } \
  | vault_stdin policy write oracle-signer - >/dev/null
ok "policy oracle-signer"

if ! v auth list -format=json | jq -e 'has("approle/")' >/dev/null; then
  v auth enable approle >/dev/null
fi
v write "auth/approle/role/$ROLE_NAME" \
  token_policies=oracle-signer \
  token_no_default_policy=true \
  token_type=service \
  token_ttl=1h \
  token_max_ttl=4h \
  token_num_uses=0 \
  token_bound_cidrs="$BACKEND_IP/32" \
  secret_id_bound_cidrs="$BACKEND_IP/32" \
  secret_id_num_uses=0 \
  secret_id_ttl=0 >/dev/null
ok "AppRole '$ROLE_NAME' (login + tokens only valid from $BACKEND_IP)"

umask 077
v read -field=role_id "auth/approle/role/$ROLE_NAME/role-id" > out/role_id
v write -f -field=secret_id "auth/approle/role/$ROLE_NAME/secret-id" > out/secret_id
ok "out/role_id, out/secret_id written (mode 600)"

# --- 4. guard policy ----------------------------------------------------------
if [[ ! -f policy.json ]]; then
  sed -e "s/__KEY_NAME__/$KEY_NAME/" -e "s/__SIGNER__/$PUBKEY/" policy.json.tpl > policy.json
else
  tmp="$(mktemp)"; jq --arg s "$PUBKEY" --arg k "$KEY_NAME" '.signer=$s | .keyName=$k' policy.json > "$tmp" && mv "$tmp" policy.json
fi
chmod 644 policy.json
docker compose up -d --build signing-guard
ok "signing-guard started with policy.json"

cat > out/backend.env <<EOF
# Add to the backend's .env  (role_id / secret_id files: copy out/role_id, out/secret_id)
WORKER_VAULT={"addr":"https://${GUARD_PUBLIC_HOST}:${GUARD_PUBLIC_PORT:-8443}","keyName":"${KEY_NAME}","publicKey":"${PUBKEY}","roleIdFile":"/etc/oracle/role_id","secretIdFile":"/etc/oracle/secret_id"}
# Must be in the PROCESS environment (systemd/pm2), not only .env — Node reads it at startup:
# NODE_EXTRA_CA_CERTS=/etc/oracle/vault-ca.crt
EOF

# --- 5. revoke root -----------------------------------------------------------
echo
echo "Copy to the backend VPS, then delete here:"
echo "  scp out/role_id out/secret_id tls/ca.crt backend:/etc/oracle/   (ca.crt → vault-ca.crt)"
echo "  shred -u out/role_id out/secret_id"
echo
read -r -p "Revoke the root token now? A new one needs $UNSEAL_THRESHOLD unseal key holders (vault operator generate-root). [Y/n] " yn
if [[ "${yn:-Y}" =~ ^[Yy]$ ]]; then
  v token revoke -self >/dev/null
  ok "root token revoked"
fi
unset ROOT
