#!/usr/bin/env bash
# Encrypted-at-rest raft snapshot (contains the transit key, encrypted by Vault's
# barrier key; useless without the unseal quorum). Store copies off-server.
# Needs a token allowed to read sys/storage/raft/snapshot.
source "$(dirname "$0")/lib.sh"

read_secret "Token with snapshot permission" TOKEN
mkdir -p backups && chmod 700 backups
f="backups/vault-$(date -u +%Y%m%dT%H%M%SZ).snap"
printf '%s\n' "$TOKEN" | docker exec -i vault sh -c \
  'read -r VAULT_TOKEN; export VAULT_TOKEN; vault operator raft snapshot save /tmp/s.snap && cat /tmp/s.snap && rm /tmp/s.snap' > "$f"
unset TOKEN
chmod 600 "$f"
ok "snapshot → $f  ($(du -h "$f" | cut -f1))"
