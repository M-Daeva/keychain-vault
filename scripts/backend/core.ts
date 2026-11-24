import { loadWorkerSigner } from "./signer.node";
import { Cluster, li, ResultType, wait } from "../common";
import { initApp } from "./app";

const CLUSTER: Cluster = Cluster.Devnet;

const PRICE_LIST: number[] = [123, 124, 123, 122];

async function main() {
  const signer = await loadWorkerSigner();
  const app = await initApp(CLUSTER, signer);

  let i = 0;
  while (true) {
    const price = PRICE_LIST[i].toString();

    try {
      await app.oracle.tryUpdateRecord(
        { data: price },
        { resultType: ResultType.BroadcastedTx }
      );
      i = i !== PRICE_LIST.length - 1 ? i + 1 : 0;

      li({ price });
    } catch (error) {
      console.error(error);
    }

    await wait(60 * 1e3);
  }
}

main();
