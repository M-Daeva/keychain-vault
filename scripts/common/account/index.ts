import { PublicKey } from "@solana/web3.js";
import { AnchorProvider, Idl, Program } from "@coral-xyz/anchor";
import { IBlockchainProvider } from "./provider";
import { getProgram } from "../utils";
import { AppToken, getTokenPubkeySet } from "../config";
import { ChainHelpers } from "./chain";
import { OracleHelpers } from "./oracle";

function getProgramSet<
  IDL_ORACLE extends Idl
>(
  anchorProvider: AnchorProvider,
  OracleIdl: any
) {
  const oracleProgram = getProgram<IDL_ORACLE>(anchorProvider, OracleIdl);

  return { oracleProgram };
}

function getHelperSetInternal<
  IDL_ORACLE extends Idl
>(
  provider: IBlockchainProvider,
  oracleProgram: Program<IDL_ORACLE>
) {
  const chain = new ChainHelpers(provider);
  const oracle = new OracleHelpers(provider, oracleProgram as any);

  return {
    chain,
    oracle,
  };
}

export function getHelperSet<
  IDL_ORACLE extends Idl
>(
  provider: IBlockchainProvider,
  anchorProvider: AnchorProvider,
  OracleIdl: any
) {
  const { oracleProgram } = getProgramSet<IDL_ORACLE>(
    anchorProvider,
    OracleIdl
  );

  return getHelperSetInternal(
    provider,
    oracleProgram
  );
}

export interface App {
  provider: IBlockchainProvider;
  chain: ChainHelpers;
  oracle: OracleHelpers;
  token: ReturnType<typeof getTokenPubkeySet>;
}
