import { PublicKey } from "@solana/web3.js";

export interface InitArgs {
  worker: PublicKey;
}

export interface UpdateRecordArgs {
  data: string;
}
