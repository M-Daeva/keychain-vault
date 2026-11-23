#!/usr/bin/env bash
# Private CA + two server certificates:
#   tls/vault/  → Vault listener (SAN: vault, localhost, 127.0.0.1) — internal + SSH tunnel
#   tls/guard/  → signing-guard  (SAN: $GUARD_PUBLIC_HOST)          — what the backend connects to
# The CA private key is written to out/ca.key: move it OFF the server after this step.
#
# Have a domain? You can use a Let's Encrypt cert for the guard instead and skip
# NODE_EXTRA_CA_CERTS on the backend.
source "$(dirname "$0")/lib.sh"
[[ $EUID -eq 0 ]] || die "run as root (sets file ownership for the containers)"

DAYS_CA=3650
DAYS_LEAF=825
mkdir -p tls/vault tls/guard out data/vault data/logs
chmod 700 out
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

if [[ -f tls/ca.crt ]]; then
  die "tls/ca.crt already exists — delete tls/ to regenerate"
fi

info "CA"
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out out/ca.key 2>/dev/null
openssl req -x509 -new -key out/ca.key -days "$DAYS_CA" -subj "/CN=oracle-vault-ca" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out tls/ca.crt
chmod 600 out/ca.key

leaf() { # leaf <dir> <cn> <san>
  local dir="$1" cn="$2" san="$3"
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$dir/server.key" 2>/dev/null
  openssl req -new -key "$dir/server.key" -subj "/CN=$cn" -out "$WORK/$cn.csr"
  cat > "$WORK/$cn.ext" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=$san
EOF
  openssl x509 -req -in "$WORK/$cn.csr" -CA tls/ca.crt -CAkey out/ca.key -CAcreateserial \
    -days "$DAYS_LEAF" -extfile "$WORK/$cn.ext" -out "$dir/server.crt" 2>/dev/null
  cp tls/ca.crt "$dir/ca.crt"
}

if [[ "$GUARD_PUBLIC_HOST" =~ ^[0-9.]+$ ]]; then GUARD_SAN="IP:$GUARD_PUBLIC_HOST"; else GUARD_SAN="DNS:$GUARD_PUBLIC_HOST"; fi

info "Vault server cert"
leaf tls/vault vault "DNS:vault,DNS:localhost,IP:127.0.0.1"
info "signing-guard server cert ($GUARD_SAN)"
leaf tls/guard signing-guard "$GUARD_SAN"
rm -f tls/ca.srl

# Ownership: each container only reads its own key
VAULT_IDS="$(docker run --rm --entrypoint id "hashicorp/vault:${VAULT_VERSION}" vault)"
VAULT_UID="$(sed -E 's/^uid=([0-9]+).*/\1/' <<<"$VAULT_IDS")"
VAULT_GID="$(sed -E 's/.*gid=([0-9]+).*/\1/' <<<"$VAULT_IDS")"
echo "VAULT_UID=$VAULT_UID VAULT_GID=$VAULT_GID" > out/ids.env

chown -R "$VAULT_UID:$VAULT_GID" tls/vault data/vault data/logs
chown -R "$GUARD_UID:$GUARD_GID" tls/guard
chmod 600 tls/vault/server.key tls/guard/server.key
chmod 644 tls/*/server.crt tls/*/ca.crt tls/ca.crt

ok "certificates written. Copy tls/ca.crt to the backend (e.g. /etc/oracle/vault-ca.crt)."
echo "  ⚠  Move out/ca.key to offline storage and delete it here: shred -u out/ca.key"
echo "Next: ./scripts/02-init-unseal.sh"
