import { describe, beforeAll, it, expect } from "vitest";
import { ResultType, type App } from "../common";
import { initTestApp } from "./setup/app";
import { AppUser } from "./setup/app-user";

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
