#!/usr/bin/env bash
# Local end-to-end test, no Vault or VPS needed:
#   your code → loadWorkerSigner (AppRole) → real signing-guard → mock Vault (ed25519)
#
# From your repo root (where scripts/ lives):
#   bun add -d tweetnacl
#   GUARD_DIR=./vault ./scripts/tests/vault/run.sh
set -euo pipefail
ROOT="$(pwd)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VAULT_DIR="$(cd "${GUARD_DIR:?set GUARD_DIR to the oracle-vault/vault folder}" && pwd)"
T="$(mktemp -d)"
PIDS=()

cleanup() {
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${PIDS[@]}"; do wait "$pid" 2>/dev/null || true; done
  rm -rf "$T"
}
trap cleanup EXIT INT TERM

# Fresh ports every run: a leftover process from an earlier run can never answer for this one
free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
VAULT_PORT="$(free_port)"
GUARD_PORT="$(free_port)"

# wait_ready <pid> <url> <log> — fail fast if the process died (e.g. EADDRINUSE)
wait_ready() {
  for _ in $(seq 1 40); do
    kill -0 "$1" 2>/dev/null || { echo "✖ process exited during startup:"; cat "$3"; exit 1; }
    [[ "$(curl -s -o /dev/null -w '%{http_code}' --cacert "$T/tls/ca.crt" "$2" || true)" != "000" ]] && return 0
    sleep 0.25
  done
  echo "✖ $2 not ready after 10s:"; cat "$3"; exit 1
}

cd "$T"

# --- throwaway CA + certs (same layout as 01-gen-tls.sh) ---
mkdir -p tls/vault tls/guard
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out ca.key 2>/dev/null
openssl req -x509 -new -key ca.key -days 1 -subj "/CN=test-ca" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign" -out tls/ca.crt 2>/dev/null
for d in vault guard; do
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "tls/$d/server.key" 2>/dev/null
  openssl req -new -key "tls/$d/server.key" -subj "/CN=$d" -out "$d.csr" 2>/dev/null
  printf "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n" > "$d.ext"
  openssl x509 -req -in "$d.csr" -CA tls/ca.crt -CAkey ca.key -CAcreateserial -days 1 -extfile "$d.ext" -out "tls/$d/server.crt" 2>/dev/null
  cp tls/ca.crt "tls/$d/"
done

# --- mock Vault ---
MOCK_VAULT_PORT="$VAULT_PORT" node "$HERE/mock-vault.mjs" 2>"$T/vault.log" &
PIDS+=("$!")
wait_ready "$!" "https://localhost:$VAULT_PORT/" "$T/vault.log"
PUB="$(python3 -c "
import base64; raw=base64.b64decode(open('mock-pub.b64').read()); a='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
n=int.from_bytes(raw,'big'); o=''
while n: n,r=divmod(n,58); o=a[r]+o
print(o)")"
echo role-1 > role_id; echo secret-1 > secret_id

# --- guard with the real policy template (CU limit raised: the test disables simulation → 1.4M CU) ---
sed -e "s/__KEY_NAME__/oracle-worker/" -e "s/__SIGNER__/$PUB/" "$VAULT_DIR/policy.json.tpl" \
  | jq '.computeBudget.maxUnitLimit = 1400000' > policy.json
( cd "$VAULT_DIR/signing-guard" && GUARD_LISTEN_PORT="$GUARD_PORT" VAULT_UPSTREAM="https://localhost:$VAULT_PORT" \
  GUARD_POLICY_FILE="$T/policy.json" GUARD_TLS_CERT="$T/tls/guard/server.crt" GUARD_TLS_KEY="$T/tls/guard/server.key" \
  GUARD_TLS_CA="$T/tls/guard/ca.crt" GUARD_ALLOWED_CIDRS=127.0.0.1/32 exec node src/server.ts > "$T/guard.log" 2>&1 ) &
PIDS+=("$!")
wait_ready "$!" "https://127.0.0.1:$GUARD_PORT/v1/sys/health" "$T/guard.log"

# --- your code ---
cd "$ROOT"
LOCALNET_RPC_URL=http://127.0.0.1:8899 DEVNET_RPC_URL=http://127.0.0.1:8899 MAINNET_RPC_URL=http://127.0.0.1:8899 \
NODE_EXTRA_CA_CERTS="$T/tls/ca.crt" EXPECTED_PUB="$PUB" \
WORKER_VAULT="{\"addr\":\"https://127.0.0.1:$GUARD_PORT\",\"keyName\":\"oracle-worker\",\"publicKey\":\"$PUB\",\"roleIdFile\":\"$T/role_id\",\"secretIdFile\":\"$T/secret_id\"}" \
bun "$HERE/guard.it-test.ts" || { echo "--- guard log"; cat "$T/guard.log"; exit 1; }