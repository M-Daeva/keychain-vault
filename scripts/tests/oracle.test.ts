import { describe, beforeAll, it, expect } from "vitest";
import { ResultType, type App } from "../common";
import { initTestApp } from "./setup/app";
import { AppUser } from "./setup/app-user";
import { bigint } from "mathjs";

describe("Oracle", () => {
  const user = new AppUser();
  const admin = user.getAdmin();
  const worker = user.getWorker();

  let app: App;

  beforeAll(async () => {
    app = await initTestApp(admin);
    user.setChain(app.chain);
  });

  it("Default flow", async () => {
    const RECORD = "123";
    const USDC_AMOUNT = 1_000;

    const [alice, bob] = await user.rotateUsers(2);

    const aliceUsdcBefore = await app.chain.getAtaBalance(
      alice.publicKey,
      app.token.USDC
    );
    const bobUsdcBefore = await app.chain.getAtaBalance(
      bob.publicKey,
      app.token.USDC
    );

    await app.chain
      .withSender(alice)
      .transferTokens(
        bigint(USDC_AMOUNT),
        app.token.USDC,
        alice.publicKey,
        bob.publicKey,
        {
          resultType: ResultType.BroadcastedTx,
        }
      );

    const aliceUsdcAfter = await app.chain.getAtaBalance(
      alice.publicKey,
      app.token.USDC
    );
    const bobUsdcAfter = await app.chain.getAtaBalance(
      bob.publicKey,
      app.token.USDC
    );

    expect(aliceUsdcBefore - aliceUsdcAfter).toBe(USDC_AMOUNT);
    expect(bobUsdcAfter - bobUsdcBefore).toBe(USDC_AMOUNT);

    // await app.oracle.tryInit(
    //   { worker: worker.publicKey },
    //   { resultType: ResultType.BroadcastedTx }
    // );

    // await app.oracle
    //   .withSender(worker)
    //   .tryUpdateRecord(
    //     { data: RECORD },
    //     { resultType: ResultType.BroadcastedTx }
    //   );

    // const record = await app.oracle.queryRecord();
    // expect(record.data).toBe(RECORD);
  });
});
