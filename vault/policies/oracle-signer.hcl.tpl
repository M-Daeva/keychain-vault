# Policy attached to the backend's AppRole tokens.
# __KEY_NAME__ is substituted by 03-configure.sh.
#
# The backend can do exactly two things: read the public key metadata and
# ask for a signature. It cannot create/rotate/export/delete keys, read other
# keys, change config, or touch any other secrets engine. The token is issued
# with token_no_default_policy=true, so not even the "default" policy applies.

# Sign with the oracle worker key (exact path: the /<hash_algorithm> variant is not granted)
path "transit/sign/__KEY_NAME__" {
  capabilities = ["update"]
}

# Read key metadata (public key, type) — used by keychain's isAvailable()
path "transit/keys/__KEY_NAME__" {
  capabilities = ["read"]
}

# Belt and braces: explicitly deny the dangerous transit paths for this key
path "transit/export/*" {
  capabilities = ["deny"]
}
path "transit/backup/*" {
  capabilities = ["deny"]
}
path "transit/keys/__KEY_NAME__/config" {
  capabilities = ["deny"]
}
path "transit/keys/__KEY_NAME__/rotate" {
  capabilities = ["deny"]
}
