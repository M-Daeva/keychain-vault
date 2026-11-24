# Initial Deployment Flow (Mainnet)


1) Set admin address for admin guard
```rs
pub const MAINNET_ADMIN: Pubkey = Pubkey::default();
```

2) Optional - Update program id and build
```bash
sudo rm -rf target/ \
&& ./run.sh id oracle \
&& ./run.sh build
```

3) Set cluster
```rs
pub const CLUSTER: Cluster = Cluster::Localnet;
```

4) Run tests
```bash
./run.sh test s
```

5) Update cluster
```rs
pub const CLUSTER: Cluster = Cluster::Mainnet;
```

6) Build program
```bash
solana-verify build --library-name oracle
```

7) Verify if correct feature was used - tests must fail now
```bash
clear && bun test-vitest
```

8) Check and write hash
```bash
clear && solana-verify get-executable-hash target/deploy/oracle.so
```

9) Deploy program. Remove keypairs like `<contract>-keypair.json` if the script will ask
```bash
./run.sh deploy oracle m
```

If deploy fails follow console instructions to generate buffer keypair (like `~/.config/solana/id.json`) and deploy using similar command
```bash
solana-keygen recover --force
# enter seed phrase proposed by CLI, then "enter", then "y"
solana -C ~/dev/.solana-configs/mainnet.yml program deploy --program-id \
  target/deploy/oracle-ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ-keypair.json \
  target/deploy/oracle.so --buffer ~/.config/solana/id.json \
  -k ../.test-wallets/solana/dev-keypair.json
```

Alternatively, close the account to get back lamports
```bash
solana -C ~/dev/.solana-configs/mainnet.yml program close --buffers -k ../.test-wallets/solana/dev-keypair.json
```

10) Check deployed program hash, compare with .so hash (update contract address)
```bash
solana-verify -c ~/dev/.solana-configs/mainnet.yml get-program-hash ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ
```

11) Add program in multisig (Squads app → Developer → Programs)

12) Change program upgrade authority. Copy command from multisig, add mainnet url

If it doesn't work use similar command (update contract address)
```bash
solana -C ~/dev/.solana-configs/mainnet.yml program set-upgrade-authority \
  ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ --new-upgrade-authority \
  <new-upgrade-authority> --skip-new-upgrade-authority-signer-check \
  -k ../.test-wallets/solana/dev-keypair.json
```

13) Verify program upgrade authority in multisig

14) Initialize program by multisig. Run `clear && bun app`
```ts
try {
  await oracle.queryConfig(true);
} catch (_) {
  await oracle.tryInit(
    {
      // oracle init params
    },
    {
      resultType: ResultType.EncodedTx,
      executor: ADDRESS.MULTISIG,
      isDisplayed: true,
    }
  );
}
```
Copy logs and create base58 encoded tx in multisig. Add title and decription. Initiate transaction, approve by each signer, execute

15) Check config of initialized contract. Run `clear && bun app` again