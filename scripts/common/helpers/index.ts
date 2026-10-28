// Wires helpers for a provider.
import type { AnchorProvider } from "@coral-xyz/anchor";
import type { PublicKey } from "@solana/web3.js";
import type { AppToken } from "../config";
import type { IBlockchainProvider } from "../provider/interface";
import OracleIdl from "../schema/idl/oracle.json";
import type { Oracle } from "../schema/types/oracle";
import { ChainHelpers } from "./chain";
import { OracleHelpers } from "./oracle";
import { getProgram } from "../utils";

export * from "./base";
export * from "./chain";
export * from "./oracle";

export interface App {
  provider: IBlockchainProvider;
  chain: ChainHelpers;
  oracle: OracleHelpers;
  token: Record<AppToken, PublicKey>;
}

/**
 * `anchorProvider` only builds ixs and decodes accounts —
 * pass readonlyAnchorProvider(...) so it can't sign anything.
 */
export function getHelperSet(
  provider: IBlockchainProvider,
  anchorProvider: AnchorProvider
) {
  return {
    chain: new ChainHelpers(provider),
    oracle: new OracleHelpers(
      provider,
      getProgram<Oracle>(anchorProvider, OracleIdl as Oracle)
    ),
  };
}
