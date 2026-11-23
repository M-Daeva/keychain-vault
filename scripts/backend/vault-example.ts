// Example: oracle worker signing through Vault (via the signing-guard).
//
//   bun scripts/backend/vault-example.ts                 # check signer + update price once
//   bun scripts/backend/vault-example.ts --price 101.25  # specific value
//   bun scripts/backend/vault-example.ts --init          # one-time: admin registers the Vault key as worker
//   bun scripts/backend/vault-example.ts --attack-demo   # what a compromised backend would try
//
// Env (.env):
//   WORKER_VAULT={"addr":"https://<vault-host>:8443","keyName":"oracle-worker","publicKey":"<base58>",
//                 "roleIdFile":"/etc/oracle/role_id","secretIdFile":"/etc/oracle/secret_id"}
//   ADMIN_KEYPAIR=/path/to/admin.json        # only for --init; keep the admin key off the server
// Process env (NOT .env — Node reads it before dotenv runs):
//   NODE_EXTRA_CA_CERTS=/etc/oracle/vault-ca.crt
import { Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { initApp } from "./app";
import { loadAdminSigner, loadWorkerSigner } from "./signer.node";
import { Cluster, handleTx, ResultType } from "../common";

const CLUSTER: Cluster = Cluster.Devnet;
const argv = process.argv.slice(2);

function flag(name: string) {
  return argv.includes(name);
}

function option(name: string) {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
}

async function expectRefused(label: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    console.error(`✖ ${label}: was SIGNED — check policy.json!`);
    process.exitCode = 1;
  } catch (e) {
    console.log(
      `✔ ${label}: refused\n    ${(e as Error).message.split("\n")[0]}`
    );
  }
}

async function main() {
  // 1. Worker signer: AppRole login → short-lived token → keychain vault backend.
  //    The private key stays inside Vault; we only ever get signatures back.
  const worker = await loadWorkerSigner();
  const app = await initApp(CLUSTER, worker); // worker = fee payer + default sender

  const balance = await app.provider.getCoinBalance(worker.publicKey);
  console.log(`worker (Vault key): ${worker.publicKey.toBase58()}`);
  console.log(`balance:            ${balance / LAMPORTS_PER_SOL} SOL`);
  if (balance < 0.002 * LAMPORTS_PER_SOL) {
    console.warn(
      "⚠  fund the worker with a small amount of SOL for fees (keep it small: it's a hot key)"
    );
  }

  // 2. One-time setup: the ADMIN (not in Vault, not on the server) sets worker = Vault key.
  if (flag("--init")) {
    const admin = await loadAdminSigner();
    console.log(
      `\ninit: admin ${admin.publicKey.toBase58()} → worker ${worker.publicKey.toBase58()}`
    );
    await app.oracle.withSender(admin).tryInit(
      { worker: worker.publicKey },
      {
        payer: admin,
        resultType: ResultType.BroadcastedTx,
        isDisplayed: false,
      }
    );
    console.log("✔ oracle initialised");
  }

  // 3. Normal operation: update the record. handleTx builds the tx, the guard
  //    decodes it (program, accounts, value, fees), Vault signs, we broadcast.
  const price = option("--price") ?? (100 + Math.random()).toFixed(4);
  console.log(`\nupdate_record("${price}")`);
  const result = await app.oracle.tryUpdateRecord(
    { data: price },
    { resultType: ResultType.BroadcastedTx }
  );
  if (typeof result === "object" && "transaction" in result) {
    console.log(`✔ tx ${result.transaction.signatures[0]}`);
  }
  const record = await app.oracle.queryRecord();
  console.log(`record: data=${record.data} ts=${record.ts.toString()}`);

  // 4. Demo: a compromised backend has valid Vault credentials, but the guard
  //    still refuses anything that isn't a sane oracle update.
  //    ⚠ Each refusal counts toward the guard's lockdown budget (default 5/hour).
  if (flag("--attack-demo")) {
    console.log("\n--- attack demo (both must be refused) ---");

    await expectRefused("drain SOL to an attacker", () =>
      handleTx(app.provider, [
        SystemProgram.transfer({
          fromPubkey: worker.publicKey,
          toPubkey: Keypair.generate().publicKey,
          lamports: 1_000_000,
        }),
      ])
    );

    await expectRefused("push a 100x price", () =>
      app.oracle.tryUpdateRecord({ data: String(Number(price) * 100) })
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
