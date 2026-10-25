import * as anchor from "@coral-xyz/anchor";
import * as spl from "@solana/spl-token";
import { IHelpers, ResultType, TxSettings } from "../interfaces";
import { IBlockchainProvider, LiteSvmProvider } from "./provider";
import { IdlAccounts } from "@coral-xyz/anchor";
import { AppToken, getMintByAppToken } from "../config";
import { Oracle } from "../schema/types/oracle";
import {
  PublicKey,
  TransactionInstruction as Ix,
  ParsedTransactionWithMeta,
  Keypair,
} from "@solana/web3.js";
import {
  fetchMultipleAccountsFactory,
  getActorsFactory,
  getAta,
  getOrCreateAtaIxs,
  getSignersFactory,
  getTokenProgramFactory,
  handleTxFactory,
  li,
  logAndReturn,
  numberToRustBuffer,
  withSenderFactory,
} from "../utils";

import * as IOracle from "../interfaces/oracle";
import * as IAOracle from "../interfaces/oracle.anchor";

type OracleAccount<T extends keyof IdlAccounts<Oracle>> =
  IdlAccounts<Oracle>[T];
export type ConfigAccount = OracleAccount<"config">;
export type RecordAccount = OracleAccount<"record">;

export class OracleHelpers implements IHelpers {
  private SYSTEM_PROGRAM: PublicKey = anchor.web3.SystemProgram.programId;
  private ASSOCIATED_TOKEN_PROGRAM: PublicKey = spl.ASSOCIATED_TOKEN_PROGRAM_ID;

  public defaultWallet: PublicKey;
  public temporarySender?: Keypair;

  public fetchMultipleAccounts: <T extends keyof IdlAccounts<Oracle>>(
    accountName: T,
    addresses: PublicKey[]
  ) => Promise<IdlAccounts<Oracle>[T][]>;

  private handleTx: (
    signerList: Keypair[],
    instructions: Ix[],
    txSettings: TxSettings
  ) => Promise<ParsedTransactionWithMeta | Ix[] | string>;

  getTokenProgram: (
    mint: PublicKey,
    isToken2022?: boolean
  ) => Promise<PublicKey>;

  public withSender: (sender: Keypair) => this;
  private getActors: (txSettings: TxSettings) => [PublicKey, PublicKey];
  private getSigners: (...additionalSigners: Keypair[]) => Keypair[];

  constructor(
    public provider: IBlockchainProvider,
    public program: anchor.Program<Oracle>
  ) {
    this.defaultWallet = provider.wallet.publicKey;
    this.program = program;
    this.provider = provider;
    this.fetchMultipleAccounts = fetchMultipleAccountsFactory(
      provider,
      program
    );
    this.handleTx = handleTxFactory(provider);
    this.getTokenProgram = getTokenProgramFactory(provider);
    this.withSender = withSenderFactory();
    this.getActors = getActorsFactory();
    this.getSigners = getSignersFactory();
  }

  async tryInit(
    args: IOracle.InitArgs,
    txSettings: TxSettings = {}
  ): Promise<ParsedTransactionWithMeta | Ix[] | string> {
    const [_payer, sender] = this.getActors(txSettings);
    const signerList = this.getSigners();

    // PDA
    const [config] = this.pdaConfig();
    const [record] = this.pdaRecord();

    const ix = await this.program.methods
      .init(...IAOracle.convertInitArgs(args))
      .accountsStrict({
        systemProgram: this.SYSTEM_PROGRAM,
        admin: sender,
        config,
        record,
      })
      .instruction();

    return this.handleTx(signerList, [ix], txSettings);
  }

  async tryUpdateRecord(
    args: IOracle.UpdateRecordArgs,
    txSettings: TxSettings = {}
  ): Promise<ParsedTransactionWithMeta | Ix[] | string> {
    const [_payer, sender] = this.getActors(txSettings);
    const signerList = this.getSigners();

    // PDA
    const [config] = this.pdaConfig();
    const [record] = this.pdaRecord();

    const ix = await this.program.methods
      .updateRecord(...IAOracle.convertUpdateRecordArgs(args))
      .accountsStrict({
        worker: sender,
        config,
        record,
      })
      .instruction();

    return this.handleTx(signerList, [ix], txSettings);
  }

  async queryConfig(isDisplayed: boolean = false): Promise<ConfigAccount> {
    const [pda] = this.pdaConfig();
    const [res] = await this.fetchMultipleAccounts("config", [pda]);
    return logAndReturn(res, isDisplayed);
  }

  async queryRecord(isDisplayed: boolean = false): Promise<RecordAccount> {
    const [pda] = this.pdaRecord();
    const [res] = await this.fetchMultipleAccounts("record", [pda]);
    return logAndReturn(res, isDisplayed);
  }

  pdaConfig(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("config")],
      this.program.programId
    );
  }

  pdaRecord(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("record")],
      this.program.programId
    );
  }
}
