# keychain-vault

A Solana oracle whose worker signing key never leaves [HashiCorp Vault](https://www.vaultproject.io/).
The backend asks for a signature through a **signing-guard** — a proxy that decodes every
transaction and forwards only valid `update_record` operations to Vault.

```
┌─────────────── backend VPS ───────────────┐       ┌────────────────── vault VPS ───────────────────┐
│ Bun backend (scripts/backend)             │       │  ufw: 8443 only from BACKEND_IP                │
│   price loop ──▶ TxSigner (vault.node.ts) │HTTPS  │  ┌───────────────┐ HTTPS ┌─────────────────┐  │
│   AppRole login (role_id + secret_id)     ├──────▶│  │ signing-guard │ ───▶ │ Vault (raft)     │  │
└────────────────────────────────────────────┘:8443 │  │ • IP allowlist│       │ • AppRole, CIDR- │  │
                                          │         │  │ • decode tx   │       │   bound tokens   │  │
                                          ▼         │  │ • policy.json │       │ • transit        │  │
                                    Solana mainnet  │  └───────────────┘       │   ed25519 key    │  │
                                          │         │                          │   non-exportable │  │
                              ┌───────────┴───────┐ │                          │ • audit log      │  │
                              │ oracle (Anchor)   │ │                          └──────────────────┘  │
                              │ init ·            │ │                          (admin: SSH tunnel)   │
                              │ update_config ·   │ └────────────────────────────────────────────────┘
                              │ update_record     │
                              └───────────────────┘
```

Why a guard in front of Vault? Vault guarantees the key can't be *copied* — it does not stop a
compromised backend from *asking for signatures*. The guard checks the exact bytes at the moment
of signing, so the worst a compromised backend can do is sign valid oracle updates within the
policy bounds. The design is based on the October 2026 Binance theft (~$6.3B) analysis:
protect the **signing process**, not just the key.

## What's inside

### 1. The oracle program (`programs/oracle`, `packages/oracle-api`)

Minimal Anchor program holding a price record:

- `init(worker)` — admin creates the config and record PDAs
- `update_config(worker: Option<Pubkey>)` — admin rotates the worker key
- `update_record(data: String)` — worker writes a new price (max 32 bytes)

On mainnet the admin authority (and the program's upgrade authority) sits behind a Squads
multisig; builds are reproducible and verifiable with
[solana-verify](https://github.com/Ellipsis-Labs/solana-verify).

### 2. The backend (`scripts/backend`, `scripts/common`)

Bun + TypeScript: price loop, instruction builders, contract-interaction layer, and the Vault
signer client (`vault.node.ts` — AppRole login, token refresh, key pinning). Runs under pm2
(`be_start.sh` / `be_stop.sh`).

### 3. The signing stack (`vault/`)

HashiCorp Vault (raft, transit ed25519 non-exportable key) + the signing-guard. The guard:

- allows only `POST /v1/transit/sign/<key>` (plus login, key metadata, health) and only
  `{"input": "<base64>"}` bodies
- decodes the transaction with a strict, dependency-free decoder and checks the exact
  program, discriminator, accounts and arguments against `policy.json`
- enforces value sanity (regex, min/max, max-deviation circuit breaker), compute-budget and
  priority-fee caps, per-minute/hour rate limits
- trips a **lockdown** after 5 rejected requests/hour — all signing stops until an operator
  restarts it
- key management: AppRole + least-privilege policy + CIDR-bound tokens and secret IDs,
  Shamir unseal quorum (3 of 5), file audit log, kill switch, quorum-generated root tokens

Full deployment and operations guide: [`vault/README.md`](vault/README.md).

## Repository layout

| Path | What it is |
|---|---|
| `programs/oracle/` | Anchor program (init, update_config, update_record) |
| `packages/` | Rust crates shared by the program (`base`, `oracle-api`) |
| `scripts/backend/` | Bun backend: price loop, signers (keypair / Vault), admin flows |
| `scripts/common/` | Shared TS: config, helpers, provider, tx, utils |
| `scripts/tests/` | Vitest + LiteSVM tests, guard end-to-end tests |
| `vault/` | Docker compose stack: Vault + signing-guard, policies, setup scripts |
| `DEPLOYMENT.md`, `UPDATE.md` | Mainnet deploy/upgrade flows |

## Quick start (development)

Requirements: Rust 1.90.0, [Bun](https://bun.sh) 1.2+, Node (for pm2 in production), Docker
with compose plugin (for the vault stack).

```bash
# program
./run.sh build          # build + copy IDL/types
bun test-vitest         # Vitest suite (LiteSVM against real program dumps)
bun test-local          # anchor test on localnet

# backend
bun install
bun run app             # scripts/backend/core.ts (devnet)

# signing stack (local end-to-end: real guard, mock Vault — no VPS needed)
bun test-guard

# everything
bun test-all
```

Production flows: program deploy/upgrade — [`DEPLOYMENT.md`](DEPLOYMENT.md) and
[`UPDATE.md`](UPDATE.md); Vault stack — [`vault/README.md`](vault/README.md).

## License

[MIT](LICENSE)
