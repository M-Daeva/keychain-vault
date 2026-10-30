// NODE ONLY (keychain backends hold API secrets).
import { readKeypair } from "./utils";
import {
  createKeychainSigner,
  type KeychainSignerConfig,
} from "@solana/keychain";
import {
  fromKeypair,
  fromKitSigner,
  type KitPartialSigner,
  type TxSigner,
} from "../common";

/** Any solana-keychain backend (vault, aws-kms, turnkey, privy, memory, ...) → TxSigner */
export async function loadSigner(
  config: KeychainSignerConfig
): Promise<TxSigner> {
  const signer = await createKeychainSigner(config);

  // Kit classifies signers by method presence; managed-broadcast backends
  // (crossmint, fordefi native) have no signTransactions and can't co-sign.
  if (!("signTransactions" in signer)) {
    throw new Error(
      `Keychain backend "${config.backend}" broadcasts transactions itself and can't be used as a transaction signer here`
    );
  }

  if (!(await signer.isAvailable())) {
    throw new Error(`Keychain backend "${config.backend}" is not available`);
  }

  // Kit brands its byte types (TransactionMessageBytes, SignatureBytes, Address).
  // fromKitSigner passes real message bytes and base58 addresses, so the cast is
  // safe; it only drops the compile-time brands.
  return fromKitSigner(signer as unknown as KitPartialSigner);
}

/**
 * Resolves a named signer from env:
 *   <NAME>_SIGNER   JSON KeychainSignerConfig, e.g. {"backend":"vault","vaultAddr":...}
 *   <NAME>_KEYPAIR  path to a solana-keygen JSON file (dev / CI only)
 * Returns undefined if neither is set.
 */
export async function loadSignerFromEnv(
  name: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<TxSigner | undefined> {
  const config = env[`${name}_SIGNER`];
  if (config) {
    return loadSigner(JSON.parse(config) as KeychainSignerConfig);
  }

  const keypairPath = env[`${name}_KEYPAIR`];
  if (keypairPath) {
    return fromKeypair(await readKeypair(keypairPath));
  }

  return undefined;
}

/**
 * Uses ADMIN_SIGNER or ADMIN_KEYPAIR env
 */
export async function loadAdminSigner(): Promise<TxSigner> {
  const fromEnv = await loadSignerFromEnv("ADMIN");
  if (!fromEnv) {
    throw new Error(
      `Admin signer not configured: set ADMIN_SIGNER or ADMIN_KEYPAIR in .env`
    );
  }

  return fromEnv;
}
