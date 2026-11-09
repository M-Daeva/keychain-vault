# Single-node Vault with integrated (raft) storage.

ui            = false
disable_mlock = true # recommended with raft; swap must be off on the host (see 00-host-setup.sh)

storage "raft" {
  path    = "/vault/data"
  node_id = "vault-1"
}

listener "tcp" {
  address         = "0.0.0.0:8200"
  cluster_address = "0.0.0.0:8201"

  tls_cert_file   = "/vault/tls/server.crt"
  tls_key_file    = "/vault/tls/server.key"
  tls_min_version = "tls13"

  # The signing-guard (fixed IP on the compose network) forwards the real
  # client IP. Vault then enforces AppRole CIDR bindings against the BACKEND
  # VPS address, not the proxy address. Any other source sending X-Forwarded-For
  # is rejected.
  x_forwarded_for_authorized_addrs      = "172.30.0.10/32"
  x_forwarded_for_reject_not_authorized = true
  x_forwarded_for_reject_not_present    = false # admin CLI over the SSH tunnel sends none

  # Don't leak version / cluster info to unauthenticated callers
  unauthenticated_metrics_access = false
}

api_addr     = "https://127.0.0.1:8200"
cluster_addr = "https://127.0.0.1:8201"

# Keep tokens short-lived by default (the AppRole sets its own TTLs too)
default_lease_ttl = "1h"
max_lease_ttl     = "24h"

log_level  = "info"
log_format = "json"
