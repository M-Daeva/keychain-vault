# Update and Migration Flow (Mainnet)


1) Make sure `Anchor.toml`, `lib.rs` in packages and programs have correct program id. Otherwise update it

2) Set cluster
```rs
pub const CLUSTER: Cluster = Cluster::Localnet;
```

3) Build and run tests
```bash
./run.sh build && bun test-vitest
```

4) Update cluster
```rs
pub const CLUSTER: Cluster = Cluster::Mainnet;
```

5) Create optimized and verifiable build
```bash
solana-verify build --library-name oracle
```

6) Verify if correct feature was used - tests must fail now
```bash
clear && bun test-vitest
```

7) Check and write hash
```bash
clear && solana-verify get-executable-hash target/deploy/oracle.so
```

8) Write buffer, save buffer address
```bash
solana -C ~/dev/.solana-configs/mainnet.yml program write-buffer target/deploy/oracle.so
```

If writing buffer fails follow console instructions to generate buffer keypair (like `~/.config/solana/id.json`) and write using similar command
```bash
solana-keygen recover --force
# enter seed phrase proposed by CLI, then "enter", then "y"
solana -C ~/dev/.solana-configs/mainnet.yml program write-buffer target/deploy/oracle.so \
  --buffer ~/.config/solana/id.json -k ../.test-wallets/solana/dev-keypair.json
```

Alternatively, close the account to get back lamports
```bash
solana -C ~/dev/.solana-configs/mainnet.yml program close --buffers \
  -k ../.test-wallets/solana/dev-keypair.json
```

9) Optional - Verify program in buffer
```bash
solana-verify -c ~/dev/.solana-configs/mainnet.yml get-buffer-hash <buffer>
```

10) Add upgrade in multisig (refund/spill address - address of buffer writer)

11) Change buffer authority (copy command from multisig)
```bash
solana -C ~/dev/.solana-configs/mainnet.yml program set-buffer-authority <buffer> \
  --new-buffer-authority <new-buffer-authority> \
  -k ../.test-wallets/solana/dev-keypair.json
```

12) Verify buffer authority in multisig

13) Optional - Resize program code account if more space required (size is difference in bytes between new and old). Specify the program address
```bash
solana -C ~/dev/.solana-configs/mainnet.yml program extend \
  ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ 10000 \
  -k ../.test-wallets/solana/dev-keypair.json
```

14) Execute upgrade in multisig (and claim lamports from buffer)

Alternatively, use the command for devnet program (out of multisig authority) updates
```bash
solana -C ~/dev/.solana-configs/devnet.yml program upgrade <buffer> \
  <devnet-program-id> \
  -k ../.test-wallets/solana/dev-keypair.json
```

15) Optional - Verify deployed program
```bash
solana-verify -c ~/dev/.solana-configs/mainnet.yml get-program-hash ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ
```

16) Optional - Make accounts snapshot

17) Prepare migrate tx and execute in multisig (use new program helpers)

18) Check states