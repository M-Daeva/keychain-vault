// Auto-generated Anchor types and converters
import * as anchor from '@coral-xyz/anchor';
import { PublicKey } from '@solana/web3.js';
import type { InitArgs, UpdateConfigArgs, UpdateRecordArgs } from './oracle';

// Anchor-generated types
export type AnchorInitArgs = [
  PublicKey
];

export type AnchorUpdateConfigArgs = [
  PublicKey | null
];

export type AnchorUpdateRecordArgs = [
  string
];


// Type converters
export function convertInitArgs(
  args: InitArgs
): AnchorInitArgs {
  return [
    args.worker
  ];
}

export function convertUpdateConfigArgs(
  args: UpdateConfigArgs
): AnchorUpdateConfigArgs {
  return [
    args.worker != null ? args.worker : null
  ];
}

export function convertUpdateRecordArgs(
  args: UpdateRecordArgs
): AnchorUpdateRecordArgs {
  return [
    args.data
  ];
}

