import { Buffer } from "buffer";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import type { TxSettings } from "../interfaces";
import type { IdlAccounts } from "@coral-xyz/anchor";
import type { Oracle } from "../schema/types/oracle";
import type { TxResult } from "../tx";
import { logAndReturn } from "../utils/log";
import { ProgramHelpers } from "./base";

import * as IOracle from "../interfaces/oracle";
import * as IAOracle from "../interfaces/oracle.anchor";

const SEED_CONFIG = "config";
const SEED_RECORD = "record";

type OracleAccount<T extends keyof IdlAccounts<Oracle>> =
  IdlAccounts<Oracle>[T];
export type ConfigAccount = OracleAccount<typeof SEED_CONFIG>;
export type RecordAccount = OracleAccount<typeof SEED_RECORD>;

export class OracleHelpers extends ProgramHelpers<Oracle> {
  async tryInit(
    args: IOracle.InitArgs,
    txSettings?: TxSettings
  ): Promise<TxResult> {
    // PDA
    const [config] = this.pdaConfig();
    const [record] = this.pdaRecord();

    const ix = await this.program.methods
      .init(...IAOracle.convertInitArgs(args))
      .accountsStrict({
        systemProgram: SystemProgram.programId,
        admin: this.senderKey(txSettings),
        config,
        record,
      })
      .instruction();

    return this.send([ix], txSettings);
  }

  async tryUpdateConfig(
    args: IOracle.UpdateConfigArgs,
    txSettings?: TxSettings
  ): Promise<TxResult> {
    // PDA
    const [config] = this.pdaConfig();

    const ix = await this.program.methods
      .updateConfig(...IAOracle.convertUpdateConfigArgs(args))
      .accountsStrict({
        sender: this.senderKey(txSettings),
        config,
      })
      .instruction();

    return this.send([ix], txSettings);
  }

  async tryUpdateRecord(
    args: IOracle.UpdateRecordArgs,
    txSettings?: TxSettings
  ): Promise<TxResult> {
    // PDA
    const [config] = this.pdaConfig();
    const [record] = this.pdaRecord();

    const ix = await this.program.methods
      .updateRecord(...IAOracle.convertUpdateRecordArgs(args))
      .accountsStrict({
        worker: this.senderKey(txSettings),
        config,
        record,
      })
      .instruction();

    return this.send([ix], txSettings);
  }

  async queryConfig(isDisplayed = false): Promise<ConfigAccount> {
    const [pda] = this.pdaConfig();
    const [res] = await this.fetchAccounts(SEED_CONFIG, [pda]);
    return logAndReturn(res, isDisplayed);
  }

  async queryRecord(isDisplayed = false): Promise<RecordAccount> {
    const [pda] = this.pdaRecord();
    const [res] = await this.fetchAccounts(SEED_RECORD, [pda]);
    return logAndReturn(res, isDisplayed);
  }

  pdaConfig(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from(SEED_CONFIG)],
      this.program.programId
    );
  }

  pdaRecord(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from(SEED_RECORD)],
      this.program.programId
    );
  }
}
