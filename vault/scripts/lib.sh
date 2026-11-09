#!/usr/bin/env bash
# Shared helpers for the setup scripts. Source it, don't run it.
set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$STACK_DIR"

die()  { echo "✖ $*" >&2; exit 1; }
info() { echo "▸ $*"; }
ok()   { echo "✔ $*"; }

[[ -f .env ]] || die ".env not found in $STACK_DIR (cp .env.example .env and edit it)"
set -a; source .env; set +a

: "${BACKEND_IP:?}" "${GUARD_PUBLIC_HOST:?}" "${KEY_NAME:?}" "${ROLE_NAME:?}"
VAULT_VERSION="${VAULT_VERSION:-2.2.1}"
UNSEAL_SHARES="${UNSEAL_SHARES:-5}"
UNSEAL_THRESHOLD="${UNSEAL_THRESHOLD:-3}"

GUARD_UID=10001
GUARD_GID=10001

# `vault` CLI inside the container. Never put a token on the command line
# (visible in `ps`): the token goes in on stdin's first line, the rest of stdin
# is passed to vault (e.g. a policy body for `vault policy write x -`).
#   vault_as "$TOKEN" read transit/keys/foo
#   { echo "$TOKEN"; cat policy.hcl; } | vault_stdin policy write name -
vault_as() {
  local token="$1"; shift
  printf '%s\n' "$token" | vault_stdin "$@"
}
vault_stdin() {
  docker exec -i vault sh -c 'read -r VAULT_TOKEN; export VAULT_TOKEN; exec vault "$@"' vault "$@"
}
# No token needed (status, operator init/unseal)
vault_noauth() {
  docker exec -i vault vault "$@"
}

vault_status_json() {
  # `vault status` exits 2 when sealed — that's not an error for us
  docker exec vault vault status -format=json 2>/dev/null || true
}

wait_for_vault() {
  info "waiting for Vault to accept connections…"
  for _ in $(seq 1 30); do
    if [[ -n "$(vault_status_json)" ]]; then return 0; fi
    sleep 2
  done
  die "Vault did not come up (docker compose logs vault)"
}

read_secret() { # read_secret "Prompt" VAR
  local __v
  read -r -s -p "$1: " __v; echo
  printf -v "$2" '%s' "$__v"
}

# base64 ed25519 public key → base58 Solana address (no external deps)
b64_to_base58() {
  python3 - "$1" <<'PY'
import base64, sys
raw = base64.b64decode(sys.argv[1])
assert len(raw) == 32, f"expected 32-byte ed25519 key, got {len(raw)}"
alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
n = int.from_bytes(raw, "big"); out = ""
while n: n, r = divmod(n, 58); out = alphabet[r] + out
print("1" * (len(raw) - len(raw.lstrip(b"\0"))) + out)
PY
}
