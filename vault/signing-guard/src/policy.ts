// Transaction policy: decides whether a message may be signed.
//
// The guard never trusts the caller's intent. It decodes the exact bytes that
// would be signed and checks them against an allowlist. Anything it doesn't
// understand is rejected (fail closed).
import { Address, decodeMessage, findProgramAddress, type DecodedMessage } from "./solana.ts";

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const DEFAULT_CU_PER_IX = 200_000;

// ---------------------------------------------------------------------------
// Policy file shape (policy.json)
// ---------------------------------------------------------------------------

export type AccountRule =
  | "$signer" // the Vault key itself
  | string // a literal base58 address
  | { pda: string[] }; // PDA of the instruction's program, utf8 seeds

export interface StringArgRule {
  type: "string";
  maxLen: number;
  /** JS regex the value must match (anchors recommended) */
  pattern?: string;
  /** If set, value is parsed as a decimal number and these bounds apply */
  min?: number;
  max?: number;
  /** Max change vs the last value this guard signed, in basis points (circuit breaker) */
  maxDeviationBps?: number;
}

export interface InstructionRule {
  name: string;
  programId: string;
  /** Anchor discriminator: first 8 bytes of the ix data */
  discriminator: number[];
  accounts: AccountRule[];
  args: StringArgRule[];
  maxPerTx?: number;
}

export interface Policy {
  keyName: string;
  signer: string;
  allowAddressLookupTables: boolean;
  computeBudget: {
    maxUnitLimit: number;
    maxUnitPriceMicroLamports: number;
    maxPriorityFeeLamports: number;
  };
  rateLimit: { perMinute: number; perHour: number };
  lockdown: { maxRejectionsPerHour: number };
  instructions: InstructionRule[];
}

// ---------------------------------------------------------------------------
// Compiled policy (addresses resolved once at startup)
// ---------------------------------------------------------------------------

interface CompiledRule extends InstructionRule {
  program: Address;
  disc: Buffer;
  expectedAccounts: Address[];
}

export interface CompiledPolicy {
  raw: Policy;
  signer: Address;
  rules: CompiledRule[];
}

export function compilePolicy(raw: Policy): CompiledPolicy {
  if (!raw.signer || raw.signer.startsWith("__")) {
    throw new Error("policy.signer is not set (run 03-configure.sh)");
  }
  const signer = Address.fromBase58(raw.signer);

  const rules = raw.instructions.map((r): CompiledRule => {
    if (r.discriminator.length !== 8) {
      throw new Error(`${r.name}: discriminator must be 8 bytes`);
    }
    const program = Address.fromBase58(r.programId);
    const expectedAccounts = r.accounts.map((a) => {
      if (a === "$signer") return signer;
      if (typeof a === "string") return Address.fromBase58(a);
      const seeds = a.pda.map((s) => Buffer.from(s, "utf8"));
      return findProgramAddress(seeds, program)[0];
    });
    return { ...r, program, disc: Buffer.from(r.discriminator), expectedAccounts };
  });

  return { raw, signer, rules };
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export class PolicyViolation extends Error {}

export interface Decision {
  /** Human-readable summary of what is being signed, for the audit log */
  summary: string[];
  /** Values to commit to state only if the signature is actually issued */
  commit: () => void;
}

/** Last value signed per instruction rule, for deviation checks. */
const lastValues = new Map<string, number>();

function fail(msg: string): never {
  throw new PolicyViolation(msg);
}

export function evaluate(policy: CompiledPolicy, messageBytes: Buffer): Decision {
  const { raw, signer } = policy;

  // Strict decode: rejects trailing bytes, non-canonical lengths, unknown versions
  let msg: DecodedMessage;
  try {
    msg = decodeMessage(messageBytes);
  } catch (e) {
    fail(`payload is not a valid Solana transaction message (${(e as Error).message}); off-chain message signing is not allowed`);
  }

  const keys = msg.staticAccountKeys;
  const { header } = msg;

  // Only our key signs, and it pays the fee
  if (header.numRequiredSignatures !== 1) {
    fail(`expected exactly 1 required signer, got ${header.numRequiredSignatures}`);
  }
  if (!keys[0]?.equals(signer)) {
    fail(`fee payer ${keys[0]?.toBase58()} is not the guarded key`);
  }

  // Lookup tables would hide accounts from this check
  if (msg.addressTableLookups.length > 0 && !raw.allowAddressLookupTables) {
    fail("address lookup tables are not allowed");
  }

  let cuLimit: number | undefined;
  let cuPrice = 0n;
  let nonBudgetIxs = 0;
  const perRule = new Map<string, number>();
  const pendingValues: [string, number][] = [];
  const summary: string[] = [];

  for (const [i, ix] of msg.compiledInstructions.entries()) {
    const programId = keys[ix.programIdIndex];
    if (!programId) fail(`ix ${i}: program index out of static keys`);
    const data = ix.data;

    // --- ComputeBudget: only limit + price, each at most once ---
    if (programId.toBase58() === COMPUTE_BUDGET) {
      const tag = data[0];
      if (tag === 2 && data.length === 5) {
        if (cuLimit !== undefined) fail("duplicate SetComputeUnitLimit");
        cuLimit = data.readUInt32LE(1);
        if (cuLimit > raw.computeBudget.maxUnitLimit) {
          fail(`compute unit limit ${cuLimit} > ${raw.computeBudget.maxUnitLimit}`);
        }
      } else if (tag === 3 && data.length === 9) {
        if (cuPrice !== 0n) fail("duplicate SetComputeUnitPrice");
        cuPrice = data.readBigUInt64LE(1);
        if (cuPrice > BigInt(raw.computeBudget.maxUnitPriceMicroLamports)) {
          fail(`compute unit price ${cuPrice} > ${raw.computeBudget.maxUnitPriceMicroLamports}`);
        }
      } else {
        fail(`ix ${i}: ComputeBudget instruction ${tag} not allowed`);
      }
      continue;
    }

    // --- Program instructions: must match an allowlisted rule exactly ---
    nonBudgetIxs++;
    const rule = policy.rules.find(
      (r) => r.program.equals(programId) && data.subarray(0, 8).equals(r.disc)
    );
    if (!rule) {
      fail(`ix ${i}: program ${programId.toBase58()} / discriminator ${data.subarray(0, 8).toString("hex")} not allowlisted`);
    }

    const count = (perRule.get(rule.name) ?? 0) + 1;
    perRule.set(rule.name, count);
    if (count > (rule.maxPerTx ?? 1)) fail(`${rule.name}: more than ${rule.maxPerTx ?? 1} per tx`);

    // Exact account list (order matters for Anchor)
    if (ix.accountKeyIndexes.length !== rule.expectedAccounts.length) {
      fail(`${rule.name}: expected ${rule.expectedAccounts.length} accounts, got ${ix.accountKeyIndexes.length}`);
    }
    ix.accountKeyIndexes.forEach((keyIdx, j) => {
      const actual = keys[keyIdx];
      if (!actual) fail(`${rule.name}: account ${j} comes from a lookup table`);
      if (!actual.equals(rule.expectedAccounts[j])) {
        fail(`${rule.name}: account ${j} is ${actual.toBase58()}, expected ${rule.expectedAccounts[j].toBase58()}`);
      }
    });

    // Args (borsh)
    let off = 8;
    const shown: string[] = [];
    for (const [k, arg] of rule.args.entries()) {
      if (arg.type !== "string") fail(`${rule.name}: unsupported arg type`);
      if (off + 4 > data.length) fail(`${rule.name}: arg ${k} truncated`);
      const len = data.readUInt32LE(off);
      off += 4;
      if (len > arg.maxLen) fail(`${rule.name}: arg ${k} length ${len} > ${arg.maxLen}`);
      if (off + len > data.length) fail(`${rule.name}: arg ${k} truncated`);
      const value = new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(off, off + len));
      off += len;

      if (arg.pattern && !new RegExp(arg.pattern).test(value)) {
        fail(`${rule.name}: arg ${k} "${value}" does not match ${arg.pattern}`);
      }
      if (arg.min !== undefined || arg.max !== undefined || arg.maxDeviationBps !== undefined) {
        const n = Number(value);
        if (!Number.isFinite(n)) fail(`${rule.name}: arg ${k} "${value}" is not a number`);
        if (arg.min !== undefined && n < arg.min) fail(`${rule.name}: ${n} < min ${arg.min}`);
        if (arg.max !== undefined && n > arg.max) fail(`${rule.name}: ${n} > max ${arg.max}`);
        const stateKey = `${rule.name}#${k}`;
        const prev = lastValues.get(stateKey);
        if (arg.maxDeviationBps !== undefined && prev !== undefined && prev !== 0) {
          const bps = (Math.abs(n - prev) / Math.abs(prev)) * 10_000;
          if (bps > arg.maxDeviationBps) {
            fail(`${rule.name}: ${prev} → ${n} moves ${bps.toFixed(0)} bps > ${arg.maxDeviationBps} (circuit breaker)`);
          }
        }
        pendingValues.push([stateKey, n]);
      }
      shown.push(JSON.stringify(value));
    }
    if (off !== data.length) fail(`${rule.name}: ${data.length - off} unexpected trailing bytes`);

    summary.push(`${rule.name}(${shown.join(", ")})`);
  }

  if (nonBudgetIxs === 0) fail("transaction has no allowlisted instruction");

  // Priority fee cap (lamports) = CU limit × price / 1e6
  const units = BigInt(cuLimit ?? DEFAULT_CU_PER_IX * nonBudgetIxs);
  const priorityFee = (units * cuPrice + 999_999n) / 1_000_000n;
  if (priorityFee > BigInt(raw.computeBudget.maxPriorityFeeLamports)) {
    fail(`priority fee ${priorityFee} lamports > ${raw.computeBudget.maxPriorityFeeLamports}`);
  }
  summary.push(`cu=${units} price=${cuPrice}µL fee≤${priorityFee}L`);

  return {
    summary,
    commit: () => pendingValues.forEach(([k, v]) => lastValues.set(k, v)),
  };
}
