import { PublicKey } from "@solana/web3.js";
import { N } from ".";

export interface InitArgs {
  worker: PublicKey;
}

export interface UpdateRecordArgs {
  data: string;
}
