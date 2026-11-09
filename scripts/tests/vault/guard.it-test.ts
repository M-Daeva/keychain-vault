// Integration test: your codebase → loadWorkerSigner (AppRole) → signing-guard → mock Vault. Run via test/run.sh
import nacl from "tweetnacl";
import { initApp } from "../../backend/app";
import { loadWorkerSigner } from "../../backend/signer.node";
import { Cluster, handleTx, ResultType } from "../../common";
import {
  Keypair,
  SystemProgram,
  VersionedTransaction,
  ComputeBudgetProgram,
} from "@solana/web3.js";

let failures = 0;
function check(label: string, cond: boolean, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${label} ${extra}`);
  if (!cond) failures++;
}

async function main() {
  const worker = await loadWorkerSigner();
  check(
    "login + isAvailable + pinned pubkey",
    worker.publicKey.toBase58() === process.env.EXPECTED_PUB
  );
  const app = await initApp(Cluster.Devnet, worker);

  const encoded = (price: string) =>
    app.oracle.tryUpdateRecord(
      { data: price },
      {
        resultType: ResultType.EncodedTxBase64,
        executor: worker,
        partialSigning: true,
        isSimulationDisabled: true,
      }
    ) as Promise<string>;

  // 1. legit update is signed with a valid signature
  const b64 = await encoded("100.5");
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  const ok = nacl.sign.detached.verify(
    tx.message.serialize(),
    tx.signatures[0],
    worker.publicKey.toBytes()
  );
  check("update_record(100.5) signed + signature valid", ok);

  // 2. second legit update within deviation
  await encoded("101");
  check("update_record(101) within 20% deviation", true);

  const refused = async (
    label: string,
    fn: () => Promise<unknown>,
    expect: RegExp
  ) => {
    try {
      await fn();
      check(label, false, "(was signed!)");
    } catch (e) {
      const m = (e as Error).message;
      check(label, expect.test(m), `→ ${m.slice(0, 140)}`);
    }
  };
  const sys = SystemProgram.transfer({
    fromPubkey: worker.publicKey,
    toPubkey: Keypair.generate().publicKey,
    lamports: 1,
  });
  const opts = {
    resultType: ResultType.EncodedTxBase64 as const,
    executor: worker,
    partialSigning: true,
    isSimulationDisabled: true,
  };

  await refused(
    "SOL transfer refused",
    () => handleTx(app.provider, [sys], opts),
    /not allowlisted/
  );
  await refused(
    "100x price refused (circuit breaker)",
    () => encoded("10100"),
    /circuit breaker/
  );
  await refused(
    "non-numeric price refused",
    () => encoded("1e9; drop"),
    /does not match/
  );
  await refused(
    "huge priority fee refused",
    async () => {
      const ixs = (await app.oracle.tryUpdateRecord(
        { data: "101" },
        { resultType: ResultType.Ixs }
      )) as any[];
      return handleTx(
        app.provider,
        [
          ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
          ComputeBudgetProgram.setComputeUnitPrice({
            microLamports: 50_000_000,
          }),
          ...ixs,
        ],
        opts
      );
    },
    /compute unit price/
  );
  // after 4 rejections + this one = 5 → the 6th trips lockdown
  await refused(
    "legit tx bundled with transfer refused",
    async () => {
      const ixs = (await app.oracle.tryUpdateRecord(
        { data: "101" },
        { resultType: ResultType.Ixs }
      )) as any[];
      return handleTx(app.provider, [...ixs, sys], opts);
    },
    /not allowlisted/
  );
  await refused(
    "6th rejection → lockdown",
    () => handleTx(app.provider, [sys], opts),
    /./
  );
  await refused(
    "legit tx refused while in lockdown",
    () => encoded("101"),
    /lockdown/
  );

  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
