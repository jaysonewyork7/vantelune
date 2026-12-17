// Audit chain — tamper-evident hash chain for the append-only audit log.
//
// Pure and dependency-free: no imports, no fetch, no secrets, no
// filesystem, no D1. Each audit entry links to the previous entry's hash,
// so any edit, deletion, or reordering after the fact breaks verification
// (verifyAuditChain reports the first broken index). Entries are never
// edited, deleted, or cleared; corrections are new entries.
//
// The hash is SHA-256 implemented here in plain TypeScript (no Node or
// Workers crypto dependency, so this module runs identically in the test
// runner and in the Worker). It is verified against the standard test
// vectors in tests/audit-chain.test.ts. This chain detects tampering with
// the stored log; it is not a signature and does not prove who wrote an
// entry — the log is local-only and in-memory, so anyone with write access
// to the process could recompute a fresh chain. Real non-repudiation would
// need durable storage plus external anchoring, which is out of scope
// (no D1 persistence without Jayson's approval).
//
// Superintelligence-grade orchestration language only — never a claim of
// superintelligence or AGI.

const SHA256_K: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const SHA256_H0: readonly number[] = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** SHA-256 of a UTF-8 string, as 64 lowercase hex characters. */
export function sha256Hex(input: string): string {
  const data = new TextEncoder().encode(input);
  const bitLength = data.length * 8;
  // Padding: 0x80, zeros until length ≡ 56 (mod 64), then 8-byte bit length.
  const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  // Bit length as two 32-bit words (input is a string; high word is 0
  // unless the input exceeds 2^29 bytes, which cannot happen in memory).
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);

  let h0 = SHA256_H0[0] as number;
  let h1 = SHA256_H0[1] as number;
  let h2 = SHA256_H0[2] as number;
  let h3 = SHA256_H0[3] as number;
  let h4 = SHA256_H0[4] as number;
  let h5 = SHA256_H0[5] as number;
  let h6 = SHA256_H0[6] as number;
  let h7 = SHA256_H0[7] as number;

  const w = new Array<number>(64);
  for (let block = 0; block < paddedLength; block += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(block + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15] as number, 7) ^ rotr(w[i - 15] as number, 18) ^ ((w[i - 15] as number) >>> 3);
      const s1 = rotr(w[i - 2] as number, 17) ^ rotr(w[i - 2] as number, 19) ^ ((w[i - 2] as number) >>> 10);
      w[i] = (((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) | 0);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let hh = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + (SHA256_K[i] as number) + (w[i] as number)) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + hh) | 0;
  }

  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  return words.map((word) => (word >>> 0).toString(16).padStart(8, "0")).join("");
}

/** Previous-hash value for the first entry of a chain (all zeros). */
export const GENESIS_PREV_HASH = "0".repeat(64);

/**
 * The hash-relevant fields of one audit entry, in fixed key order so
 * JSON.stringify is deterministic. Every field of the entry that is not a
 * hash itself is included: leaving a field out would let it be edited
 * without breaking the chain.
 */
export interface AuditChainCore {
  timestamp: string;
  actor: string;
  command: string;
  category: string | null;
  departments: string[];
  owner: string | null;
  taskId: string | null;
  action: string;
  stage: string | null;
  evidenceSummary: string | null;
  eventType: string | null;
  eventId: string | null;
}

/** Hash one entry: SHA-256 of the previous hash plus the canonical core. */
export function hashAuditEntry(prevHash: string, core: AuditChainCore): string {
  return sha256Hex(`${prevHash}\n${JSON.stringify(core)}`);
}

/** An audit entry carrying its chain links. */
export interface ChainedAuditEntry extends AuditChainCore {
  prevHash: string;
  entryHash: string;
}

/** Extract the hash-relevant core from a chained entry (fixed key order). */
export function auditEntryCore(entry: ChainedAuditEntry): AuditChainCore {
  return {
    timestamp: entry.timestamp,
    actor: entry.actor,
    command: entry.command,
    category: entry.category,
    departments: [...entry.departments],
    owner: entry.owner,
    taskId: entry.taskId,
    action: entry.action,
    stage: entry.stage,
    evidenceSummary: entry.evidenceSummary,
    eventType: entry.eventType,
    eventId: entry.eventId,
  };
}

export interface ChainVerification {
  valid: boolean;
  /** Index of the first entry that breaks the chain, or null when valid. */
  brokenIndex: number | null;
  /** What broke at that index: a bad link, a bad hash, or null when valid. */
  reason: "prev_hash_mismatch" | "hash_mismatch" | null;
}

/**
 * Verify a whole chain in order. Returns the first broken index so a
 * caller can report exactly where tampering starts; an empty chain is
 * valid. Does not mutate the entries.
 */
export function verifyAuditChain(entries: readonly ChainedAuditEntry[]): ChainVerification {
  let prevHash = GENESIS_PREV_HASH;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as ChainedAuditEntry;
    if (entry.prevHash !== prevHash) {
      return { valid: false, brokenIndex: i, reason: "prev_hash_mismatch" };
    }
    const expected = hashAuditEntry(prevHash, auditEntryCore(entry));
    if (expected !== entry.entryHash) {
      return { valid: false, brokenIndex: i, reason: "hash_mismatch" };
    }
    prevHash = entry.entryHash;
  }
  return { valid: true, brokenIndex: null, reason: null };
}
