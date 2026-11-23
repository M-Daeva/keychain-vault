// Cross-checks the zero-dependency decoder against @solana/web3.js (dev-only).
import { test, assert } from "vitest";
import { randomBytes } from "node:crypto";
import {
  Address,
  base58Decode,
  base58Encode,
  decodeMessage,
  findProgramAddress,
  isOnCurve,
} from "../src/solana.ts";
import {
  ComputeBudgetProgram,
  Keypair,
  MessageV0,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  AddressLookupTableAccount,
} from "@solana/web3.js";

test("base58 round-trips like web3.js (incl. leading zeros)", () => {
  for (let i = 0; i < 300; i++) {
    const b = randomBytes(32);
    if (i % 10 === 0) b.fill(0, 0, i % 7);
    const s = new PublicKey(b).toBase58();
    assert.equal(base58Encode(b), s);
    assert.deepEqual(base58Decode(s), b);
  }
  assert.throws(() => base58Decode("0OIl"));
});

test("isOnCurve matches web3.js on random bytes and real pubkeys", () => {
  for (let i = 0; i < 500; i++) {
    const b = randomBytes(32);
    assert.equal(isOnCurve(b), PublicKey.isOnCurve(b), base58Encode(b));
  }
  for (let i = 0; i < 100; i++) {
    assert.equal(isOnCurve(Keypair.generate().publicKey.toBytes()), true);
  }
});

test("PDA derivation matches findProgramAddressSync", () => {
  const programs = [
    "ETjeCWbPjsV54tER3gatC9XM6C3V9zausPThymreTUMQ",
    ...Array.from({ length: 30 }, () =>
      Keypair.generate().publicKey.toBase58()
    ),
  ];
  for (const p of programs) {
    for (const seeds of [["config"], ["record"], ["a", "bc"], [""]]) {
      const buf = seeds.map((s) => Buffer.from(s));
      const [want, wantBump] = PublicKey.findProgramAddressSync(
        buf,
        new PublicKey(p)
      );
      const [got, gotBump] = findProgramAddress(buf, Address.fromBase58(p));
      assert.equal(got.toBase58(), want.toBase58());
      assert.equal(gotBump, wantBump);
    }
  }
});

function sampleIxs(payer: PublicKey) {
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 50_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1234 }),
    SystemProgram.transfer({
      fromPubkey: payer,
      toPubkey: Keypair.generate().publicKey,
      lamports: 5,
    }),
    new TransactionInstruction({
      programId: Keypair.generate().publicKey,
      keys: [
        { pubkey: payer, isSigner: true, isWritable: true },
        {
          pubkey: Keypair.generate().publicKey,
          isSigner: false,
          isWritable: false,
        },
      ],
      data: randomBytes(200), // > 127 → multi-byte shortvec
    }),
  ];
}

function assertSame(
  bytes: Buffer,
  expected: {
    header: any;
    staticAccountKeys: PublicKey[];
    compiledInstructions: any[];
    addressTableLookups: any[];
  }
) {
  const got = decodeMessage(bytes);
  assert.deepEqual(got.header, expected.header);
  assert.deepEqual(
    got.staticAccountKeys.map(String),
    expected.staticAccountKeys.map(String)
  );
  assert.equal(
    got.compiledInstructions.length,
    expected.compiledInstructions.length
  );
  got.compiledInstructions.forEach((ix, i) => {
    const e = expected.compiledInstructions[i];
    assert.equal(ix.programIdIndex, e.programIdIndex);
    assert.deepEqual(ix.accountKeyIndexes, [...e.accountKeyIndexes]);
    assert.deepEqual(ix.data, Buffer.from(e.data));
  });
  assert.equal(
    got.addressTableLookups.length,
    expected.addressTableLookups.length
  );
  return got;
}

test("decodes legacy messages like web3.js", () => {
  const payer = Keypair.generate().publicKey;
  const tx = new Transaction({
    feePayer: payer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
  }).add(...sampleIxs(payer));
  const msg = tx.compileMessage();
  const got = assertSame(msg.serialize(), msg);
  assert.equal(got.version, "legacy");
});

test("decodes v0 messages with lookup tables like web3.js", () => {
  const payer = Keypair.generate().publicKey;
  const ixs = sampleIxs(payer);
  const lut = new AddressLookupTableAccount({
    key: Keypair.generate().publicKey,
    state: {
      deactivationSlot: BigInt("18446744073709551615"),
      lastExtendedSlot: 0,
      lastExtendedSlotStartIndex: 0,
      addresses: [ixs[3].keys[1].pubkey, ixs[2].keys[1].pubkey],
    },
  });
  const msg = MessageV0.compile({
    payerKey: payer,
    instructions: ixs,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    addressLookupTableAccounts: [lut],
  });
  const got = assertSame(Buffer.from(msg.serialize()), msg);
  assert.equal(got.version, 0);
  assert.equal(got.addressTableLookups.length, 1);
  assert.equal(
    got.addressTableLookups[0].accountKey.toBase58(),
    lut.key.toBase58()
  );
});

test("rejects malformed input", () => {
  const payer = Keypair.generate().publicKey;
  const tx = new Transaction({
    feePayer: payer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
  }).add(...sampleIxs(payer));
  const good = tx.compileMessage().serialize();

  assert.throws(
    () => decodeMessage(Buffer.concat([good, Buffer.from([0])])),
    /trailing/
  );
  assert.throws(
    () => decodeMessage(good.subarray(0, good.length - 1)),
    /end of message/
  );
  assert.throws(() => decodeMessage(Buffer.from("hello world")));
  assert.throws(
    () => decodeMessage(Buffer.concat([Buffer.from([0x81]), good])),
    /version 1/
  );
  // non-minimal shortvec: account count 0x05 written as [0x85, 0x00]
  const nonCanonical = Buffer.concat([
    good.subarray(0, 3),
    Buffer.from([0x80 | good[3], 0x00]),
    good.subarray(4),
  ]);
  assert.throws(() => decodeMessage(nonCanonical), /non-canonical/);
});
