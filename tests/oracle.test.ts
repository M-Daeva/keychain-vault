import { describe, it, expect, beforeAll } from "vitest";
import { ResultType } from "../scripts/common/interfaces";
import { AppToken, Cluster } from "../scripts/common/config";
import { initApp, shouldFailAsync } from "./litesvm-suite";
import { AppUser } from "../scripts/common/config/litesvm";
import { Keypair, PublicKey } from "@solana/web3.js";
import { App } from "../scripts/common/account";
import { li } from "../scripts/common/utils";

const CLUSTER: Cluster = Cluster.Localnet;

describe("Oracle", () => {
  const user = new AppUser();
  const adminKeypair = user.getAdmin();
  const worker = user.getWorker();
  const payer = user.getPayer();

  let app: App;
  let token: Record<AppToken, PublicKey>;

  beforeAll(async () => {
    app = await initApp(CLUSTER, adminKeypair);
    ({ token } = app);
    user.setChain(app.chain);
  });

  it("Default flow", async () => {
    const RECORD = "123";

    await app.oracle.tryInit(
      { worker: worker.publicKey },
      { resultType: ResultType.BroadcastedTx }
    );

    await app.oracle
      .withSender(worker)
      .tryUpdateRecord(
        { data: RECORD },
        { resultType: ResultType.BroadcastedTx }
      );

    const record = await app.oracle.queryRecord();
    expect(record.data).toBe(RECORD);
  });
});
