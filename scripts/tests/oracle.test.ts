import { describe, beforeAll, it, expect } from "vitest";
import { AppToken, ResultType, type App } from "../common";
import { initTestApp } from "./setup/app";
import { AppUser } from "./setup/app-user";
import { bigint } from "mathjs";
import { getPriceByAppTokenLocal } from "./setup/litesvm-config";
import { PublicKey } from "@solana/web3.js";

describe("Oracle", () => {
  const user = new AppUser();
  const admin = user.getAdmin();
  const worker = user.getWorker();

  let app: App;
  let token: Record<AppToken, PublicKey>;

  beforeAll(async () => {
    app = await initTestApp(admin);
    ({ token } = app);
    user.setChain(app.chain);
  });

  it("Default flow", async () => {
    const RECORD = "123";
    const USDC_AMOUNT = 1_000;

    const [alice, bob] = await user.rotateUsers(2);

    const aliceUsdcBefore = await app.chain.getAtaBalance(
      alice.publicKey,
      token.USDC
    );
    const bobUsdcBefore = await app.chain.getAtaBalance(
      bob.publicKey,
      token.USDC
    );

    await app.chain
      .withSender(alice)
      .transferTokens(
        bigint(USDC_AMOUNT),
        token.USDC,
        alice.publicKey,
        bob.publicKey,
        {
          resultType: ResultType.BroadcastedTx,
        }
      );

    const aliceUsdcAfter = await app.chain.getAtaBalance(
      alice.publicKey,
      token.USDC
    );
    const bobUsdcAfter = await app.chain.getAtaBalance(
      bob.publicKey,
      token.USDC
    );

    expect(aliceUsdcBefore - aliceUsdcAfter).toBe(USDC_AMOUNT);
    expect(bobUsdcAfter - bobUsdcBefore).toBe(USDC_AMOUNT);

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

    const wBTCPrice = getPriceByAppTokenLocal(AppToken.wBTC);
    expect(wBTCPrice).toBe(100_000);
  });
});
