// Zero-dependency Solana primitives the guard needs: base58, PDA derivation and
// a strict transaction-message decoder (legacy + v0).
//
// Kept dependency-free on purpose: this process holds the line between a
// possibly-compromised backend and the signing key, so every third-party
// package here would be attack surface (and CVE noise in the image scan).
import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// base58
// ---------------------------------------------------------------------------

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ALPHABET_MAP = new Map([...ALPHABET].map((c, i) => [c, BigInt(i)]));

export function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function base58Decode(s: string): Buffer {
  let n = 0n;
  for (const c of s) {
    const v = ALPHABET_MAP.get(c);
    if (v === undefined) throw new Error(`invalid base58 character "${c}"`);
    n = n * 58n + v;
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Buffer.from(bytes);
}

/** 32-byte address. Compare with .equals(), print with .toBase58(). */
export class Address {
  readonly bytes: Buffer;
  constructor(bytes: Uint8Array) {
    if (bytes.length !== 32) throw new Error(`address must be 32 bytes, got ${bytes.length}`);
    this.bytes = Buffer.from(bytes);
  }
  static fromBase58(s: string): Address {
    return new Address(base58Decode(s));
  }
  equals(other: Address): boolean {
    return this.bytes.equals(other.bytes);
  }
  toBase58(): string {
    return base58Encode(this.bytes);
  }
  toString(): string {
    return this.toBase58();
  }
}

// ---------------------------------------------------------------------------
// PDA derivation (findProgramAddressSync equivalent)
// ---------------------------------------------------------------------------

// ed25519 curve: -x² + y² = 1 + d·x²·y²  (mod p)
const P = 2n ** 255n - 19n;
const D = mod(-121665n * modInv(121666n));

function mod(a: bigint): bigint {
  const r = a % P;
  return r >= 0n ? r : r + P;
}
function modPow(b: bigint, e: bigint): bigint {
  let r = 1n;
  b = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
function modInv(a: bigint): bigint {
  return modPow(a, P - 2n);
}

/** Is this 32-byte string a valid compressed ed25519 point? (PDAs must NOT be) */
export function isOnCurve(bytes: Uint8Array): boolean {
  const b = Buffer.from(bytes);
  const xSign = b[31] >> 7;
  b[31] &= 0x7f;
  const y = BigInt("0x" + Buffer.from(b).reverse().toString("hex"));
  if (y >= P) return false;
  // x² = (y² − 1) / (d·y² + 1)
  const y2 = mod(y * y);
  const x2 = mod((y2 - 1n) * modInv(mod(D * y2 + 1n)));
  if (x2 === 0n) return xSign === 0;
  // x² must be a quadratic residue (Euler's criterion)
  return modPow(x2, (P - 1n) / 2n) === 1n;
}

const PDA_MARKER = Buffer.from("ProgramDerivedAddress");

export function findProgramAddress(seeds: Uint8Array[], programId: Address): [Address, number] {
  for (const s of seeds) if (s.length > 32) throw new Error("PDA seed longer than 32 bytes");
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash("sha256");
    for (const s of seeds) h.update(s);
    h.update(Buffer.from([bump])).update(programId.bytes).update(PDA_MARKER);
    const candidate = h.digest();
    if (!isOnCurve(candidate)) return [new Address(candidate), bump];
  }
  throw new Error("no viable PDA bump");
}

// ---------------------------------------------------------------------------
// Transaction message decoder (strict)
// ---------------------------------------------------------------------------

export interface CompiledInstruction {
  programIdIndex: number;
  accountKeyIndexes: number[];
  data: Buffer;
}

export interface AddressTableLookup {
  accountKey: Address;
  writableIndexes: number[];
  readonlyIndexes: number[];
}

export interface DecodedMessage {
  version: "legacy" | 0;
  header: {
    numRequiredSignatures: number;
    numReadonlySignedAccounts: number;
    numReadonlyUnsignedAccounts: number;
  };
  staticAccountKeys: Address[];
  recentBlockhash: Address;
  compiledInstructions: CompiledInstruction[];
  addressTableLookups: AddressTableLookup[];
}

class Reader {
  private off = 0;
  private readonly buf: Buffer;
  constructor(buf: Buffer) {
    this.buf = buf;
  }
  get done(): boolean {
    return this.off === this.buf.length;
  }
  u8(): number {
    if (this.off >= this.buf.length) throw new Error("unexpected end of message");
    return this.buf[this.off++];
  }
  bytes(n: number): Buffer {
    if (this.off + n > this.buf.length) throw new Error("unexpected end of message");
    const out = this.buf.subarray(this.off, this.off + n);
    this.off += n;
    return out;
  }
  /** compact-u16 ("shortvec"); rejects non-minimal encodings */
  shortU16(): number {
    let value = 0;
    for (let i = 0; i < 3; i++) {
      const b = this.u8();
      value |= (b & 0x7f) << (7 * i);
      if ((b & 0x80) === 0) {
        if (i > 0 && b === 0) throw new Error("non-canonical shortvec");
        if (value > 0xffff) throw new Error("shortvec overflow");
        return value;
      }
    }
    throw new Error("shortvec too long");
  }
  byteArray(): number[] {
    return [...this.bytes(this.shortU16())];
  }
}

/** Decodes a legacy or v0 message. Throws on anything malformed, unknown or with trailing bytes. */
export function decodeMessage(buf: Buffer): DecodedMessage {
  const r = new Reader(buf);

  let version: "legacy" | 0 = "legacy";
  let first = r.u8();
  if (first & 0x80) {
    const v = first & 0x7f;
    if (v !== 0) throw new Error(`unsupported message version ${v}`);
    version = 0;
    first = r.u8();
  }
  const header = {
    numRequiredSignatures: first,
    numReadonlySignedAccounts: r.u8(),
    numReadonlyUnsignedAccounts: r.u8(),
  };

  const staticAccountKeys = Array.from({ length: r.shortU16() }, () => new Address(r.bytes(32)));
  const recentBlockhash = new Address(r.bytes(32));

  const compiledInstructions = Array.from({ length: r.shortU16() }, () => ({
    programIdIndex: r.u8(),
    accountKeyIndexes: r.byteArray(),
    data: Buffer.from(r.bytes(r.shortU16())),
  }));

  const addressTableLookups: AddressTableLookup[] =
    version === 0
      ? Array.from({ length: r.shortU16() }, () => ({
          accountKey: new Address(r.bytes(32)),
          writableIndexes: r.byteArray(),
          readonlyIndexes: r.byteArray(),
        }))
      : [];

  if (!r.done) throw new Error("trailing bytes after message");

  const { numRequiredSignatures, numReadonlySignedAccounts, numReadonlyUnsignedAccounts } = header;
  if (
    numRequiredSignatures > staticAccountKeys.length ||
    numReadonlySignedAccounts > numRequiredSignatures ||
    numReadonlyUnsignedAccounts > staticAccountKeys.length - numRequiredSignatures
  ) {
    throw new Error("inconsistent message header");
  }

  return { version, header, staticAccountKeys, recentBlockhash, compiledInstructions, addressTableLookups };
}
