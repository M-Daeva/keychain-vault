# Oracle worker key in HashiCorp Vault (+ signing-guard)

The worker key that updates prices is generated **inside Vault** (transit engine, ed25519, non-exportable).
Your backend never sees it: it sends the transaction message, Vault returns a signature.
A small **signing-guard** sits in front of Vault and refuses to forward anything that isn't a sane
`update_record` transaction. That second part addresses how the Binance hack worked.

```
┌──────────── backend VPS ─────────────┐        ┌─────────────────── vault VPS ───────────────────────┐
│ price loop                           │        │  ufw + DOCKER-USER: 8443 only from BACKEND_IP       │
│  └ handleTx → TxSigner (vault.node)  │ HTTPS  │  ┌───────────────┐  HTTPS   ┌────────────────────┐  │
│     AppRole login (role_id+secret_id)├───────▶│  │ signing-guard │ ───────▶ │ Vault (raft)       │  │
│     keychain "vault" backend         │ :8443  │  │ • route allow │  XFF=ip  │ • AppRole, CIDR-   │  │
└──────────────────────────────────────┘        │  │ • decode tx   │          │   bound tokens 1h  │  │
                                                │  │ • policy.json │          │ • transit ed25519  │  │
                                                │  │ • rate limit  │          │   non-exportable   │  │
                                                │  │ • lockdown    │          │ • audit log        │  │
                                                │  └───────────────┘          └─────────┬──────────┘  │
                                                │                         127.0.0.1:8200 (SSH tunnel) │
                                                └─────────────────────────────────────────────────────┘
```

| Path | What it is |
|---|---|
| `vault/` | Deploy to the Vault VPS (e.g. `/opt/oracle-vault`). Docker compose, Vault config, setup scripts, guard |
| `vault/signing-guard/` | Vault-compatible allowlist proxy that decodes and checks every tx before Vault signs it. Zero runtime npm dependencies, distroless image |
| `vault/policy.json.tpl` | Guard policy: allowed program, instruction, accounts, value format, fee caps, rate limits |
| `scripts/backend/vault.node.ts` | AppRole login, token refresh, keychain `vault` backend → your `TxSigner` |
| `scripts/backend/signer.node.ts` | Replaces yours: adds `<NAME>_VAULT` env and `loadWorkerSigner()` |
| `scripts/backend/vault-example.ts` | Example: init (admin), update price (worker via Vault), attack demo |
| `test/` | Local end-to-end test: your code → real guard → mock Vault (no VPS needed) |

---

## 1. Deploy Vault (Ubuntu 24.04)

Use a **separate VPS** from the backend if you can. If the backend box gets owned, the Vault box,
its unseal keys and its policy file stay out of reach.

Servers get only what they run: each VPS checks out just its part of the repo with a git sparse
checkout, so `git pull` still works for updates.

```bash
# on the Vault VPS, as root: clone ONLY vault/ (no programs/, scripts/, Cargo files, ...)
git clone --filter=blob:none --no-checkout https://github.com/M-Daeva/keychain-vault.git /opt/oracle-vault
cd /opt/oracle-vault
git sparse-checkout set --no-cone '/vault/'
git checkout main
cd vault && chmod +x scripts/*.sh
cp .env.example .env && nano .env            # BACKEND_IP, GUARD_PUBLIC_HOST, UNSEAL_SHARES/THRESHOLD, ...

tmux new -s setup                            # survives SSH drops: `tmux attach -t setup`
ADMIN_SSH_CIDR=<your.ip>/32 ./scripts/00-host-setup.sh   # docker, ufw, swap off, no core dumps
./scripts/01-gen-tls.sh        # private CA + certs; then move out/ca.key offline
./scripts/02-init-unseal.sh    # init: prints the unseal shares + root token ONCE, then unseals
./scripts/03-configure.sh      # audit log, transit key, policy, AppRole, guard; offers to revoke root
```

Already cloned the whole repo? Trim it in place: `cd /opt/oracle-vault && git sparse-checkout set --no-cone '/vault/'`.
That removes every tracked file outside `vault/` and keeps your git-ignored `.env`, `data/`, `tls/` and `out/`.
`<your.ip>` is the address you SSH from: `echo "$SSH_CLIENT" | cut -d' ' -f1` on the VPS.

`03-configure.sh` prints the worker's **Solana address** and writes:

- `out/role_id`, `out/secret_id`: the backend's credentials. `scp` them to the backend, then `shred -u`.
- `out/backend.env`: the `WORKER_VAULT=...` line for the backend `.env`.
- `policy.json`: the guard policy with the signer address filled in. Review it, and commit it.

After **every reboot** Vault comes up sealed. Key holders run `./scripts/unseal.sh`
(`UNSEAL_THRESHOLD` shares). That's the price of a key that can't be pulled from a disk snapshot.
If you need unattended restarts, use auto-unseal with a cloud KMS. It's convenient, but the
cloud account then becomes part of what you trust.

Admin access to Vault: `ssh -L 8200:127.0.0.1:8200 vault-vps`, then `VAULT_ADDR=https://127.0.0.1:8200 VAULT_CACERT=tls/ca.crt vault ...`.
A root token for maintenance is created only with a quorum (`vault operator generate-root`) and revoked afterwards.

## 2. Backend

```bash
apt-get update && apt-get install -y unzip
curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash -s "bun-v1.2.13"
# on the backend VPS, as root: clone ONLY what the backend runs
git clone --filter=blob:none --no-checkout https://github.com/M-Daeva/keychain-vault.git /opt/oracle-backend
cd /opt/oracle-backend
git sparse-checkout set --no-cone \
  '/package.json' '/bun.lock' '/tsconfig.json' \
  '/ecosystem.config.cjs' '/be_start.sh' '/be_stop.sh' \
  '/scripts/common/' '/scripts/backend/' \
  '!/scripts/backend/codegen.ts' '!/scripts/backend/generate-types.ts' \
  '!/scripts/backend/idl-converter.ts' '!/scripts/backend/update-program-set.ts'
git checkout main
bun install --frozen-lockfile --production   # skips devDependencies (test tools, codegen)
```

If something fails to import after `--production`, a package your backend uses is listed under
`devDependencies`. Move it to `dependencies` in your repo.

**Credentials.** Create them by hand, pasting the values from the Vault VPS
(`cat out/role_id out/secret_id tls/ca.crt` there):

```bash
mkdir -p /etc/oracle && chmod 700 /etc/oracle
nano /etc/oracle/role_id        # paste role_id
nano /etc/oracle/secret_id      # paste secret_id
nano /etc/oracle/vault-ca.crt   # paste the whole ca.crt, BEGIN/END lines included
chmod 400 /etc/oracle/*         # if the backend runs as another user: chown that user first
```

Then delete them on the Vault VPS: `shred -u out/role_id out/secret_id`.

**Config** in `/opt/oracle-backend/.env`:

```ini
WORKER_VAULT={"addr":"https://<vault-vps-ip>:8443","keyName":"oracle-worker","publicKey":"<from 03-configure>","roleIdFile":"/etc/oracle/role_id","secretIdFile":"/etc/oracle/secret_id"}
LOCALNET_RPC_URL=http://127.0.0.1:8899
DEVNET_RPC_URL=https://api.devnet.solana.com
MAINNET_RPC_URL=https://api.mainnet-beta.solana.com
```

No `ADMIN_*` on the server: run `vault-example.ts --init` (which needs `ADMIN_KEYPAIR`) from your own machine.
On your machine you can keep several signers in `.env` and pick one with `WORKER_SOURCE=vault|signer|keypair`.

`NODE_EXTRA_CA_CERTS=/etc/oracle/vault-ca.crt` must be set in the **process** environment
(systemd `Environment=`, pm2 `env`, or shell). Node and Bun read it at startup, before dotenv runs.
If you use a real domain with a Let's Encrypt certificate on the guard, you don't need it at all.

```bash
NODE_EXTRA_CA_CERTS=/etc/oracle/vault-ca.crt bun scripts/backend/vault-example.ts --price 101.25   # update through Vault
NODE_EXTRA_CA_CERTS=/etc/oracle/vault-ca.crt bun scripts/backend/vault-example.ts --attack-demo    # transfer + 100x price → both refused
```

In your own code, nothing else changes:

```ts
const worker = await loadWorkerSigner();          // WORKER_VAULT
const app = await initApp(Cluster.Mainnet, worker);
await app.oracle.tryUpdateRecord({ data: price }); // guard checks it, Vault signs
```

**Run it with pm2.** pm2 itself runs on Node (Ubuntu's 18.x is enough); the backend runs on Bun.
`ecosystem.config.cjs` sets `NODE_EXTRA_CA_CERTS`, the working directory and the restart policy.

```bash
apt-get install -y nodejs npm && npm install -g pm2
pm2 startup systemd          # once: start pm2 (and the saved apps) on boot

cd /opt/oracle-backend
./be_start.sh                # starts "core", or reloads it if already running; saves the list
pm2 logs core                # follow logs
./be_stop.sh                 # stop
```

Updates: `cd /opt/oracle-backend && git pull && ./be_start.sh`. Run
`bun install --frozen-lockfile --production` first if `package.json` or `bun.lock` changed.

Tokens last 1h and are bound to `BACKEND_IP`. `vault.node.ts` logs in again before expiry, and once more
if Vault reports an expired or revoked token. It never retries a guard refusal.

## 3. Test locally

```bash
cp -r test/ <your-repo>/test && cd <your-repo> && bun add -d tweetnacl
GUARD_DIR=/path/to/oracle-vault/vault ./test/run.sh
```

This runs your real `handleTx` / `loadWorkerSigner` against the real guard and a mock Vault. It checks:
a legit update is signed and verifies; SOL transfer, 100x price, malformed value, huge priority fee and a
legit ix bundled with a transfer are refused; the 6th refusal trips lockdown and blocks everything.

---

## 4. The Binance lesson: protect *signing*, not just the key

The October 2026 Binance theft (~$6.3B) wasn't a key leak. Attackers got into the infrastructure
around the hot-wallet signing service, reportedly starting from an engineer's laptop, and made it
sign their own transactions. The signer did its job perfectly: it signed whatever it was asked to.

**Vault on its own does not stop that.** Vault guarantees the key can't be *copied*. Anyone holding
the backend's AppRole credentials can still *ask Vault to sign*. If your backend VPS is compromised,
the attacker has those credentials. So this project adds controls where it matters, at the moment of
signing. A guard alone isn't enough either, so the controls are layered:

### Implemented here

| Control | Where | What it stops |
|---|---|---|
| **Intent check on the exact bytes.** The guard decodes the message: only `ComputeBudget` + `oracle.update_record`, exact accounts (`worker`, `config` PDA, `record` PDA), worker = sole signer & fee payer, no lookup tables, canonical encoding | `policy.ts` | "Sign this transfer / approval / random program call." Off-chain message signing is rejected too |
| **Value sanity.** Price must match a regex and min/max bounds, and can't move > 20% from the last signed value | `policy.json` | A compromised feeder pushing a manipulated price (the actual damage an oracle attack does) |
| **No pre-signed transactions.** System program is blocked, so durable nonces are impossible and every signature expires with its blockhash (~1 min) | by construction | Batches signed now and broadcast later (TRM noted pre-signed batch execution in the Binance attack) |
| **Fee caps + rate limits** (30/min, 1200/h) | guard | Draining the worker's SOL through priority fees; mass signing |
| **Lockdown circuit breaker.** 5 refusals/hour → ALL signing stops until a human restarts the guard; optional webhook alert (`GUARD_ALERT_WEBHOOK`) | guard | An attacker probing the policy. They get a handful of tries and then a page goes out |
| **Narrow API surface.** Only 4 routes; only `{input}` in sign bodies (no `batch_input`, `prehashed`, hash-path variants); Vault itself only on localhost | guard + compose | Using the backend's token for anything else, or reaching Vault's API directly |
| **Least privilege in Vault.** Token can only `sign` + `read` one key. Key is non-exportable and non-deletable. `token_no_default_policy`; CIDR-bound login and tokens (works through the proxy via trusted X-Forwarded-For) | `03-configure.sh` | Stolen `secret_id` used from another IP; key export; policy tampering via the backend |
| **No single human can change the rules.** Root token revoked; a new one needs 3 of 5 unseal-share holders | Shamir quorum | The "one compromised engineer laptop" path to reconfiguring the signer |
| **Kill switch.** `emergency-stop.sh` (stop guard) / `emergency-stop.sh seal` | scripts | Bleeding continuing while you investigate |
| **Audit trail** in two places: Vault audit log (every request, HMAC'd) + guard decision log (decoded tx summary) | `data/logs`, `docker logs signing-guard` | Not knowing what was signed |

### Worth adding (idea level)

1. **Separate admin from worker, on chain.** Your `core.ts` uses one signer for both. The admin
   (authority over `init`/config) should be a hardware wallet or a Squads multisig and never sit on a
   server. The worker in Vault can then only ever write the price record.
2. **Add an `update_worker` instruction (admin-only) to the program.** Right now `Config.worker` is set
   once in `init` and can't be changed. If the worker is ever misused you can't revoke it on chain. This is
   the most important program change.
3. **Enforce bounds in the program too:** max deviation per update and a minimum interval between updates.
   The guard is a second line. The program is the only check that can't be bypassed, even if the whole
   Vault host falls.
4. **Independent verification in the guard.** Binance's signer trusted its requester. Let the guard fetch
   a reference price itself (Pyth, an exchange API) and refuse values that diverge. Then a compromised
   backend can't invent a price, it can only relay a true one.
5. **Watch the chain from a third place.** A tiny monitor that alerts when the worker address signs any tx
   that isn't `update_record`, or its balance drops unexpectedly. Keep the worker's SOL balance small and
   top it up from a cold wallet.
6. **Harden the humans.** Binance reportedly started with a fake job interview on a DevOps laptop. Use SSH
   keys on hardware tokens, `ADMIN_SSH_CIDR`, no Vault or SSH credentials on daily-driver machines, and
   review `policy.json` changes like code (it's the real security boundary).
7. **mTLS between backend and guard** as a third authentication factor on top of IP and AppRole.

### Residual risk, stated plainly

If the backend is compromised, the attacker can still sign *valid oracle updates* within the policy:
up to 20% per step and 30 per minute, until the circuit breaker, your monitor, or on-chain bounds catch it.
Items 3 and 4 above close that gap. If the **Vault VPS** is compromised with root while Vault is unsealed,
the key's memory and the guard config are exposed. That's why it should be a separate, minimal box that
only a quorum can administer.

## 5. Operations

| Task | Command |
|---|---|
| Unseal after reboot | `./scripts/unseal.sh` |
| Stop all signing now | `./scripts/emergency-stop.sh` (add `seal` to also seal Vault) |
| Resume after lockdown | investigate `docker logs signing-guard`, then `docker compose restart signing-guard` |
| Rotate backend secret_id | `./scripts/rotate-secret-id.sh` (needs a quorum-generated admin token) |
| Backup | `./scripts/backup.sh`: raft snapshot, encrypted by Vault's barrier, useless without the unseal quorum |
| Change policy | edit `policy.json` → `docker compose restart signing-guard` |
| Audit log | `data/logs/audit.log`; set up logrotate with `copytruncate` |

Notes: the keychain Vault backend requires HTTPS and hard-codes the `transit/` mount path, so don't
move the mount. Pin the Vault image tag (`VAULT_VERSION`) and the guard's base image by digest
for production.

**Image hygiene.** The guard has no runtime npm dependencies (its Solana decoder is ~250 lines in
`src/solana.ts`, cross-checked against web3.js by `npm test`) and runs on
`gcr.io/distroless/nodejs24-debian13:nonroot`: no shell, apk or npm. Scan both images after each
rebuild and rebuild monthly for base-image fixes:

```bash
docker compose build --pull signing-guard
docker scout cves oracle-vault-signing-guard     # or: trivy image oracle-vault-signing-guard
docker scout cves hashicorp/vault:${VAULT_VERSION}
```
