import { loadAdminSigner } from "./signer.node";
import { Cluster, ResultType } from "../common";
import { initApp } from "./app";

const CLUSTER: Cluster = Cluster.Devnet;

async function main() {
  const adminSigner = await loadAdminSigner();
  const app = await initApp(CLUSTER, adminSigner);

  // await app.oracle.tryInit(
  //   { worker: ownerKeypair.publicKey },
  //   { resultType: ResultType.BroadcastedTx }
  // );

  await app.oracle.tryUpdateRecord(
    { data: "123" },
    { resultType: ResultType.BroadcastedTx, isDisplayed: true }
  );

  await app.oracle.queryRecord(true);
}

main();
