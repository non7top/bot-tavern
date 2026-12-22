import crypto from "node:crypto";

const BLOCK_BYTES = 64;
const DIGEST_BYTES = 32;
const CHACHA_KEY_BYTES = 32;
const CHACHA_NONCE_BYTES = 12;
const POLY_TAG_BYTES = 16;
const POLY1305_PRIME = (1n << 130n) - 5n;
const MASK_128 = (1n << 128n) - 1n;

const BLAKE2S_IV = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const CHACHA_CONST = new Uint32Array([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);

// RFC 7693 section 2.7 message schedule permutations.
const SIGMA: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;
const rotl = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;
const get = (arr: ArrayLike<number>, i: number) => arr[i] ?? 0;

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (get(bytes, offset) | (get(bytes, offset + 1) << 8) | (get(bytes, offset + 2) << 16) | (get(bytes, offset + 3) << 24)) >>> 0;
}

function blakeMix(v: Uint32Array, a: number, b: number, c: number, d: number, x: number, y: number): void {
  let va = (get(v, a) + get(v, b) + x) >>> 0;
  let vd = rotr(get(v, d) ^ va, 16);
  let vc = (get(v, c) + vd) >>> 0;
  let vb = rotr(get(v, b) ^ vc, 12);
  va = (va + vb + y) >>> 0;
  vd = rotr(vd ^ va, 8);
  vc = (vc + vd) >>> 0;
  vb = rotr(vb ^ vc, 7);
  v[a] = va;
  v[b] = vb;
  v[c] = vc;
  v[d] = vd;
}

function toBytes(data: crypto.BinaryLike, encoding?: crypto.Encoding): Uint8Array {
  if (typeof data === "string") {
    return Buffer.from(data, encoding ?? "utf8");
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

function keyToBytes(key: crypto.CipherKey | crypto.KeyObject): Uint8Array {
  if (typeof key === "object" && key !== null && "export" in key) {
    return key.export();
  }
  return toBytes(key);
}

class Blake2s256Hash {
  private readonly h = new Uint32Array(BLAKE2S_IV);
  private readonly buf = new Uint8Array(BLOCK_BYTES);
  private readonly m = new Uint32Array(16);
  private readonly v = new Uint32Array(16);
  private bufLen = 0;
  private bytesLow = 0;
  private bytesHigh = 0;
  private finalized = false;

  constructor() {
    this.h[0] = (get(this.h, 0) ^ 0x01010020) >>> 0;
  }

  update(data: crypto.BinaryLike, inputEncoding?: crypto.Encoding): this {
    if (this.finalized) {
      throw new Error("Digest already called");
    }
    const bytes = toBytes(data, inputEncoding);
    let offset = 0;
    while (offset < bytes.length) {
      if (this.bufLen === BLOCK_BYTES) {
        this.addCount(BLOCK_BYTES);
        this.compress(false);
        this.bufLen = 0;
      }
      const take = Math.min(BLOCK_BYTES - this.bufLen, bytes.length - offset);
      this.buf.set(bytes.subarray(offset, offset + take), this.bufLen);
      this.bufLen += take;
      offset += take;
    }
    return this;
  }

  digest(): Buffer;
  digest(encoding: crypto.BinaryToTextEncoding): string;
  digest(encoding?: crypto.BinaryToTextEncoding): Buffer | string {
    if (this.finalized) {
      throw new Error("Digest already called");
    }
    this.finalized = true;
    this.addCount(this.bufLen);
    this.buf.fill(0, this.bufLen);
    this.compress(true);
    const out = Buffer.allocUnsafe(DIGEST_BYTES);
    for (let i = 0; i < 8; i++) {
      out.writeUInt32LE(get(this.h, i), i * 4);
    }
    this.h.fill(0);
    this.buf.fill(0);
    this.m.fill(0);
    this.v.fill(0);
    return encoding ? out.toString(encoding) : out;
  }

  private addCount(n: number): void {
    const nextLow = this.bytesLow + n;
    if (nextLow > 0xffffffff) {
      this.bytesHigh = (this.bytesHigh + Math.floor(nextLow / 0x100000000)) >>> 0;
    }
    this.bytesLow = nextLow >>> 0;
  }

  private compress(last: boolean): void {
    const { h, v, m, buf } = this;
    for (let i = 0; i < 16; i++) {
      m[i] = readU32LE(buf, i * 4);
    }
    v.set(h, 0);
    v.set(BLAKE2S_IV, 8);
    v[12] = (get(v, 12) ^ this.bytesLow) >>> 0;
    v[13] = (get(v, 13) ^ this.bytesHigh) >>> 0;
    if (last) {
      v[14] = (get(v, 14) ^ 0xffffffff) >>> 0;
    }
    for (let round = 0; round < 10; round++) {
      const s = SIGMA[round] ?? [];
      blakeMix(v, 0, 4, 8, 12, get(m, get(s, 0)), get(m, get(s, 1)));
      blakeMix(v, 1, 5, 9, 13, get(m, get(s, 2)), get(m, get(s, 3)));
      blakeMix(v, 2, 6, 10, 14, get(m, get(s, 4)), get(m, get(s, 5)));
      blakeMix(v, 3, 7, 11, 15, get(m, get(s, 6)), get(m, get(s, 7)));
      blakeMix(v, 0, 5, 10, 15, get(m, get(s, 8)), get(m, get(s, 9)));
      blakeMix(v, 1, 6, 11, 12, get(m, get(s, 10)), get(m, get(s, 11)));
      blakeMix(v, 2, 7, 8, 13, get(m, get(s, 12)), get(m, get(s, 13)));
      blakeMix(v, 3, 4, 9, 14, get(m, get(s, 14)), get(m, get(s, 15)));
    }
    for (let i = 0; i < 8; i++) {
      h[i] = (get(h, i) ^ get(v, i) ^ get(v, i + 8)) >>> 0;
    }
  }
}

class Blake2s256Hmac {
  private readonly inner = new Blake2s256Hash();
  private readonly opad = new Uint8Array(BLOCK_BYTES);

  constructor(key: crypto.BinaryLike | crypto.KeyObject) {
    const raw = keyToBytes(key);
    const normalized = raw.length > BLOCK_BYTES ? new Blake2s256Hash().update(raw).digest() : raw;
    const ipad = new Uint8Array(BLOCK_BYTES);
    for (let i = 0; i < BLOCK_BYTES; i++) {
      const byte = i < normalized.length ? get(normalized, i) : 0;
      ipad[i] = byte ^ 0x36;
      this.opad[i] = byte ^ 0x5c;
    }
    this.inner.update(ipad);
    ipad.fill(0);
    if (normalized !== raw) {
      normalized.fill(0);
    }
  }

  update(data: crypto.BinaryLike, inputEncoding?: crypto.Encoding): this {
    this.inner.update(data, inputEncoding);
    return this;
  }

  digest(): Buffer;
  digest(encoding: crypto.BinaryToTextEncoding): string;
  digest(encoding?: crypto.BinaryToTextEncoding): Buffer | string {
    const innerDigest = this.inner.digest();
    const outer = new Blake2s256Hash().update(this.opad).update(innerDigest);
    this.opad.fill(0);
    innerDigest.fill(0);
    return encoding ? outer.digest(encoding) : outer.digest();
  }
}

function chachaQuarter(x: Uint32Array, a: number, b: number, c: number, d: number): void {
  let xa = (get(x, a) + get(x, b)) >>> 0;
  let xd = rotl(get(x, d) ^ xa, 16);
  let xc = (get(x, c) + xd) >>> 0;
  let xb = rotl(get(x, b) ^ xc, 12);
  xa = (xa + xb) >>> 0;
  xd = rotl(xd ^ xa, 8);
  xc = (xc + xd) >>> 0;
  xb = rotl(xb ^ xc, 7);
  x[a] = xa;
  x[b] = xb;
  x[c] = xc;
  x[d] = xd;
}

function chachaBlock(key: Uint32Array, counter: number, nonce: Uint32Array, out: Uint8Array): void {
  const x = new Uint32Array(16);
  x.set(CHACHA_CONST, 0);
  x.set(key, 4);
  x[12] = counter >>> 0;
  x.set(nonce, 13);
  const w = new Uint32Array(x);
  for (let i = 0; i < 10; i++) {
    chachaQuarter(w, 0, 4, 8, 12);
    chachaQuarter(w, 1, 5, 9, 13);
    chachaQuarter(w, 2, 6, 10, 14);
    chachaQuarter(w, 3, 7, 11, 15);
    chachaQuarter(w, 0, 5, 10, 15);
    chachaQuarter(w, 1, 6, 11, 12);
    chachaQuarter(w, 2, 7, 8, 13);
    chachaQuarter(w, 3, 4, 9, 14);
  }
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i < 16; i++) {
    view.setUint32(i * 4, (get(w, i) + get(x, i)) >>> 0, true);
  }
  x.fill(0);
  w.fill(0);
}

function leToBigInt(bytes: Uint8Array): bigint {
  let result = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    result = (result << 8n) | BigInt(get(bytes, i));
  }
  return result;
}

class Poly1305 {
  private readonly r: bigint;
  private readonly s: bigint;
  private a = 0n;
  private readonly buf = new Uint8Array(POLY_TAG_BYTES);
  private bufLen = 0;

  constructor(key: Uint8Array) {
    const rBytes = new Uint8Array(key.subarray(0, 16));
    rBytes[3] = get(rBytes, 3) & 15;
    rBytes[7] = get(rBytes, 7) & 15;
    rBytes[11] = get(rBytes, 11) & 15;
    rBytes[15] = get(rBytes, 15) & 15;
    rBytes[4] = get(rBytes, 4) & 252;
    rBytes[8] = get(rBytes, 8) & 252;
    rBytes[12] = get(rBytes, 12) & 252;
    this.r = leToBigInt(rBytes);
    this.s = leToBigInt(key.subarray(16, 32));
    rBytes.fill(0);
  }

  update(data: Uint8Array): void {
    let offset = 0;
    while (offset < data.length) {
      const take = Math.min(POLY_TAG_BYTES - this.bufLen, data.length - offset);
      this.buf.set(data.subarray(offset, offset + take), this.bufLen);
      this.bufLen += take;
      offset += take;
      if (this.bufLen === POLY_TAG_BYTES) {
        this.block(this.buf);
        this.bufLen = 0;
      }
    }
  }

  pad16(len: number): void {
    const rem = len % 16;
    if (rem !== 0) {
      this.update(new Uint8Array(16 - rem));
    }
  }

  digest(): Buffer {
    if (this.bufLen > 0) {
      this.block(this.buf.subarray(0, this.bufLen));
      this.bufLen = 0;
    }
    const tag = (this.a + this.s) & MASK_128;
    const out = Buffer.allocUnsafe(POLY_TAG_BYTES);
    out.writeBigUInt64LE(tag & 0xffffffffffffffffn, 0);
    out.writeBigUInt64LE(tag >> 64n, 8);
    this.buf.fill(0);
    this.a = 0n;
    return out;
  }

  private block(chunk: Uint8Array): void {
    const n = leToBigInt(chunk) + (1n << BigInt(8 * chunk.length));
    this.a = ((this.a + n) * this.r) % POLY1305_PRIME;
  }
}

class ChaCha20Poly1305State {
  private readonly keyWords = new Uint32Array(8);
  private readonly nonceWords = new Uint32Array(3);
  private readonly keystream = new Uint8Array(64);
  private poly: Poly1305;
  private aad = Buffer.alloc(0);
  private aadDone = false;
  private cipherBytes = 0;
  private counter = 1;
  private streamOffset = 64;
  private tag: Buffer | null = null;
  private expectedTag: Buffer | null = null;
  private finalized = false;

  constructor(
    private readonly encrypting: boolean,
    key: crypto.CipherKey,
    iv: crypto.BinaryLike,
    options?: crypto.CipherGCMOptions,
  ) {
    const keyBytes = keyToBytes(key);
    const ivBytes = toBytes(iv);
    if (keyBytes.length !== CHACHA_KEY_BYTES) {
      throw new RangeError("Invalid key length");
    }
    if (ivBytes.length !== CHACHA_NONCE_BYTES) {
      throw new RangeError("Invalid initialization vector");
    }
    if (options?.authTagLength !== undefined && options.authTagLength !== POLY_TAG_BYTES) {
      throw new RangeError("Invalid authentication tag length");
    }
    for (let i = 0; i < 8; i++) {
      this.keyWords[i] = readU32LE(keyBytes, i * 4);
    }
    for (let i = 0; i < 3; i++) {
      this.nonceWords[i] = readU32LE(ivBytes, i * 4);
    }
    const otk = new Uint8Array(64);
    chachaBlock(this.keyWords, 0, this.nonceWords, otk);
    this.poly = new Poly1305(otk.subarray(0, 32));
    otk.fill(0);
  }

  setAAD(buffer: NodeJS.ArrayBufferView, _options?: { plaintextLength?: number }): this {
    if (this.aadDone || this.finalized) {
      throw new Error("Invalid state");
    }
    this.aad = Buffer.from(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
    return this;
  }

  setAuthTag(tag: NodeJS.ArrayBufferView): this {
    if (this.encrypting || this.finalized) {
      throw new Error("Invalid state");
    }
    this.expectedTag = Buffer.from(new Uint8Array(tag.buffer, tag.byteOffset, tag.byteLength));
    return this;
  }

  update(data: crypto.BinaryLike, inputEncoding?: crypto.Encoding): Buffer {
    if (this.finalized) {
      throw new Error("Invalid state");
    }
    if (!this.aadDone) {
      this.aadDone = true;
      this.poly.update(this.aad);
      this.poly.pad16(this.aad.length);
    }
    const input = toBytes(data, inputEncoding);
    const out = Buffer.allocUnsafe(input.length);
    for (let i = 0; i < input.length; i++) {
      if (this.streamOffset === 64) {
        chachaBlock(this.keyWords, this.counter++, this.nonceWords, this.keystream);
        this.streamOffset = 0;
      }
      out[i] = get(input, i) ^ get(this.keystream, this.streamOffset++);
    }
    this.poly.update(this.encrypting ? out : input);
    this.cipherBytes += input.length;
    return out;
  }

  final(): Buffer {
    if (this.finalized) {
      throw new Error("Invalid state");
    }
    this.finalized = true;
    if (!this.aadDone) {
      this.aadDone = true;
      this.poly.update(this.aad);
      this.poly.pad16(this.aad.length);
    }
    this.poly.pad16(this.cipherBytes);
    const lengths = Buffer.allocUnsafe(16);
    lengths.writeBigUInt64LE(BigInt(this.aad.length), 0);
    lengths.writeBigUInt64LE(BigInt(this.cipherBytes), 8);
    this.poly.update(lengths);
    const computed = this.poly.digest();
    this.keyWords.fill(0);
    this.nonceWords.fill(0);
    this.keystream.fill(0);
    if (this.encrypting) {
      this.tag = computed;
      return Buffer.alloc(0);
    }
    if (!this.expectedTag || this.expectedTag.length !== POLY_TAG_BYTES || !crypto.timingSafeEqual(computed, this.expectedTag)) {
      throw new Error("Unsupported state or unable to authenticate data");
    }
    return Buffer.alloc(0);
  }

  getAuthTag(): Buffer {
    if (!this.encrypting || !this.tag) {
      throw new Error("Invalid state");
    }
    return Buffer.from(this.tag);
  }
}

export function createBlake2s256Hash(): crypto.Hash {
  return new Blake2s256Hash() as unknown as crypto.Hash;
}

export function createBlake2s256Hmac(key: crypto.BinaryLike | crypto.KeyObject): crypto.Hmac {
  return new Blake2s256Hmac(key) as unknown as crypto.Hmac;
}

export function createChaCha20Poly1305Cipher(
  key: crypto.CipherKey,
  iv: crypto.BinaryLike,
  options?: crypto.CipherGCMOptions,
): crypto.CipherGCM {
  return new ChaCha20Poly1305State(true, key, iv, options) as unknown as crypto.CipherGCM;
}

export function createChaCha20Poly1305Decipher(
  key: crypto.CipherKey,
  iv: crypto.BinaryLike,
  options?: crypto.CipherGCMOptions,
): crypto.DecipherGCM {
  return new ChaCha20Poly1305State(false, key, iv, options) as unknown as crypto.DecipherGCM;
}

const isBlake2s256 = (algorithm: string) => algorithm.toLowerCase() === "blake2s256";
const isChaCha20Poly1305 = (algorithm: string) => algorithm.toLowerCase() === "chacha20-poly1305";

function needsBlake2sShim(target: Pick<typeof crypto, "createHash">): boolean {
  try {
    target.createHash("blake2s256");
    return false;
  } catch {
    return true;
  }
}

function needsChaChaShim(target: Pick<typeof crypto, "createCipheriv">): boolean {
  try {
    target.createCipheriv("chacha20-poly1305", Buffer.alloc(CHACHA_KEY_BYTES), Buffer.alloc(CHACHA_NONCE_BYTES), { authTagLength: POLY_TAG_BYTES });
    return false;
  } catch {
    return true;
  }
}

/** Electron links node:crypto against BoringSSL, which lacks blake2s256 and chacha20-poly1305 needed by noise-nk. */
export function installElectronCryptoShim(
  target: Pick<typeof crypto, "createHash" | "createHmac" | "createCipheriv" | "createDecipheriv"> = crypto,
): boolean {
  let patched = false;
  if (needsBlake2sShim(target)) {
    const origCreateHash = target.createHash.bind(target);
    const origCreateHmac = target.createHmac.bind(target);
    target.createHash = ((algorithm: string, options?: crypto.HashOptions) =>
      isBlake2s256(algorithm) ? createBlake2s256Hash() : origCreateHash(algorithm, options)) as typeof crypto.createHash;
    target.createHmac = ((
      algorithm: string,
      key: crypto.BinaryLike | crypto.KeyObject,
      options?: Parameters<typeof crypto.createHmac>[2],
    ) => (isBlake2s256(algorithm) ? createBlake2s256Hmac(key) : origCreateHmac(algorithm, key, options))) as typeof crypto.createHmac;
    patched = true;
  }
  if (needsChaChaShim(target)) {
    const origCreateCipheriv = target.createCipheriv.bind(target);
    const origCreateDecipheriv = target.createDecipheriv.bind(target);
    target.createCipheriv = ((
      algorithm: string,
      key: crypto.CipherKey,
      iv: crypto.BinaryLike | null,
      options?: crypto.CipherGCMOptions,
    ) =>
      isChaCha20Poly1305(algorithm)
        ? createChaCha20Poly1305Cipher(key, iv ?? Buffer.alloc(0), options)
        : origCreateCipheriv(algorithm as crypto.CipherGCMTypes, key, iv, options)) as typeof crypto.createCipheriv;
    target.createDecipheriv = ((
      algorithm: string,
      key: crypto.CipherKey,
      iv: crypto.BinaryLike | null,
      options?: crypto.CipherGCMOptions,
    ) =>
      isChaCha20Poly1305(algorithm)
        ? createChaCha20Poly1305Decipher(key, iv ?? Buffer.alloc(0), options)
        : origCreateDecipheriv(algorithm as crypto.CipherGCMTypes, key, iv, options)) as typeof crypto.createDecipheriv;
    patched = true;
  }
  return patched;
}
