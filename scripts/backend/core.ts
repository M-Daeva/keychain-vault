import { loadWorkerSigner } from "./signer.node";
import { Cluster, ResultType } from "../common";
import { initApp } from "./app";

const CLUSTER: Cluster = Cluster.Devnet;

async function main() {
  const signer = await loadWorkerSigner();
  const app = await initApp(CLUSTER, signer);

  // await app.oracle.tryInit(
  //   { worker: ownerKeypair.publicKey },
  //   { resultType: ResultType.BroadcastedTx }
  // );

  await app.oracle.tryUpdateRecord(
    { data: "456" },
    { resultType: ResultType.BroadcastedTx, isDisplayed: true }
  );

  await app.oracle.queryRecord(true);
}

main();
