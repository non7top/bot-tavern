import crypto from "node:crypto";
import { keyId, matchesKeyId, NkInitiator, NkResponder } from "noise-nk";
import { describe, expect, it } from "vitest";
import {
  createBlake2s256Hash,
  createBlake2s256Hmac,
  createChaCha20Poly1305Cipher,
  createChaCha20Poly1305Decipher,
  installElectronCryptoShim,
} from "./cryptoShim.js";

describe("Electron crypto shim", () => {
  it("matches RFC 7693 Appendix B vector for abc", () => {
    expect(createBlake2s256Hash().update("abc").digest("hex")).toBe(
      "508c5e8c327c14e2e1a72ba34eeb452f37458b209ed63a294d999b4c86675982",
    );
  });

  it("matches Node OpenSSL blake2s256 across empty, boundary, and chunked inputs", () => {
    for (const len of [0, 1, 31, 63, 64, 65, 127, 128, 129, 513]) {
      const data = Buffer.alloc(len);
      for (let i = 0; i < len; i++) {
        data[i] = (i * 131 + 7) & 0xff;
      }
      const expected = crypto.createHash("blake2s256").update(data).digest();
      expect(createBlake2s256Hash().update(data).digest()).toEqual(expected);

      const chunked = createBlake2s256Hash();
      for (let offset = 0; offset < data.length; offset += 17) {
        chunked.update(data.subarray(offset, offset + 17));
      }
      expect(chunked.digest()).toEqual(expected);
    }
  });

  it("matches Node OpenSSL HMAC-blake2s256 across key and message sizes", () => {
    for (const keyLen of [0, 1, 32, 64, 65, 100]) {
      const key = Buffer.alloc(keyLen, 0x42);
      const msg = Buffer.from("Noise_NK_25519_ChaChaPoly_BLAKE2s test payload");
      const expected = crypto.createHmac("blake2s256", key).update(msg).digest();
      expect(createBlake2s256Hmac(key).update(msg).digest()).toEqual(expected);
    }
  });

  it("matches RFC 8439 section 2.8.2 AEAD ChaCha20-Poly1305 test vector", () => {
    const key = Buffer.from("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f", "hex");
    const iv = Buffer.from("070000004041424344454647", "hex");
    const aad = Buffer.from("50515253c0c1c2c3c4c5c6c7", "hex");
    const plaintext = Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
    const cipher = createChaCha20Poly1305Cipher(key, iv, { authTagLength: 16 });
    cipher.setAAD(aad, { plaintextLength: plaintext.length });
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    expect(ciphertext.toString("hex")).toBe(
      "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b6116",
    );
    expect(tag.toString("hex")).toBe("1ae10b594f09e26a7e902ecbd0600691");

    const decipher = createChaCha20Poly1305Decipher(key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    decipher.setAAD(aad, { plaintextLength: ciphertext.length });
    expect(Buffer.concat([decipher.update(ciphertext), decipher.final()])).toEqual(plaintext);
  });

  it("matches Node OpenSSL chacha20-poly1305 across lengths and rejects tampered tags/aad", () => {
    const key = Buffer.alloc(32, 0x19);
    const iv = Buffer.alloc(12, 0x2a);
    for (const aadLen of [0, 12, 16, 33]) {
      for (const msgLen of [0, 1, 15, 16, 63, 64, 65, 257]) {
        const aad = Buffer.alloc(aadLen, 0x55);
        const msg = Buffer.alloc(msgLen);
        for (let i = 0; i < msgLen; i++) {
          msg[i] = (i * 73 + 11) & 0xff;
        }
        const nativeCipher = crypto.createCipheriv("chacha20-poly1305", key, iv, { authTagLength: 16 });
        nativeCipher.setAAD(aad, { plaintextLength: msg.length });
        const expectedCt = Buffer.concat([nativeCipher.update(msg), nativeCipher.final()]);
        const expectedTag = nativeCipher.getAuthTag();

        const shimCipher = createChaCha20Poly1305Cipher(key, iv, { authTagLength: 16 });
        shimCipher.setAAD(aad, { plaintextLength: msg.length });
        const actualCt = Buffer.concat([
          shimCipher.update(msg.subarray(0, Math.floor(msg.length / 2))),
          shimCipher.update(msg.subarray(Math.floor(msg.length / 2))),
          shimCipher.final(),
        ]);
        expect(actualCt).toEqual(expectedCt);
        expect(shimCipher.getAuthTag()).toEqual(expectedTag);

        const shimDecipher = createChaCha20Poly1305Decipher(key, iv, { authTagLength: 16 });
        shimDecipher.setAuthTag(expectedTag);
        shimDecipher.setAAD(aad, { plaintextLength: actualCt.length });
        expect(Buffer.concat([shimDecipher.update(actualCt), shimDecipher.final()])).toEqual(msg);

        const badTag = Buffer.from(expectedTag);
        badTag[0] = (badTag[0] ?? 0) ^ 1;
        const badDecipher = createChaCha20Poly1305Decipher(key, iv, { authTagLength: 16 });
        badDecipher.setAuthTag(badTag);
        badDecipher.setAAD(aad, { plaintextLength: actualCt.length });
        expect(() => {
          badDecipher.update(actualCt);
          badDecipher.final();
        }).toThrow();
      }
    }
  });

  it("installs on a crypto object lacking blake2s256 and chacha20-poly1305 and delegates others", () => {
    const fakeCrypto = {
      createHash: (algorithm: string, options?: crypto.HashOptions) => {
        if (algorithm.toLowerCase() === "blake2s256") {
          throw new Error("Digest method not supported");
        }
        return crypto.createHash(algorithm, options);
      },
      createHmac: (algorithm: string, key: crypto.BinaryLike | crypto.KeyObject, options?: Parameters<typeof crypto.createHmac>[2]) => {
        if (algorithm.toLowerCase() === "blake2s256") {
          throw new Error("Digest method not supported");
        }
        return crypto.createHmac(algorithm, key, options);
      },
      createCipheriv: ((algorithm: string, key: crypto.CipherKey, iv: crypto.BinaryLike | null, options?: crypto.CipherGCMOptions) => {
        if (algorithm.toLowerCase() === "chacha20-poly1305") {
          throw new Error("Unknown cipher");
        }
        return crypto.createCipheriv(algorithm as crypto.CipherGCMTypes, key, iv, options);
      }) as typeof crypto.createCipheriv,
      createDecipheriv: ((algorithm: string, key: crypto.CipherKey, iv: crypto.BinaryLike | null, options?: crypto.CipherGCMOptions) => {
        if (algorithm.toLowerCase() === "chacha20-poly1305") {
          throw new Error("Unknown cipher");
        }
        return crypto.createDecipheriv(algorithm as crypto.CipherGCMTypes, key, iv, options);
      }) as typeof crypto.createDecipheriv,
    };
    expect(installElectronCryptoShim(fakeCrypto)).toBe(true);
    expect(fakeCrypto.createHash("blake2s256").update("abc").digest()).toEqual(crypto.createHash("blake2s256").update("abc").digest());
    expect(fakeCrypto.createHmac("blake2s256", "k").update("m").digest()).toEqual(crypto.createHmac("blake2s256", "k").update("m").digest());
    expect(fakeCrypto.createHash("sha256").update("abc").digest()).toEqual(crypto.createHash("sha256").update("abc").digest());
    const c = fakeCrypto.createCipheriv("chacha20-poly1305", Buffer.alloc(32), Buffer.alloc(12), { authTagLength: 16 });
    c.setAAD(Buffer.from("ad"));
    const ct = Buffer.concat([c.update("hi"), c.final()]);
    const d = fakeCrypto.createDecipheriv("chacha20-poly1305", Buffer.alloc(32), Buffer.alloc(12), { authTagLength: 16 });
    d.setAuthTag(c.getAuthTag());
    d.setAAD(Buffer.from("ad"));
    expect(Buffer.concat([d.update(ct), d.final()]).toString()).toBe("hi");
  });

  it("completes a noise-nk keyId check and full handshake through the patched crypto object", () => {
    const origCreateHash = crypto.createHash;
    const origCreateHmac = crypto.createHmac;
    const origCreateCipheriv = crypto.createCipheriv;
    const origCreateDecipheriv = crypto.createDecipheriv;
    const staticKey = {
      privateKey: Buffer.from("0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20", "hex"),
      publicKey: Buffer.alloc(32),
    };

    const nativeId = (() => {
      const pub = crypto.createPublicKey(
        crypto.createPrivateKey({
          key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), staticKey.privateKey]),
          format: "der",
          type: "pkcs8",
        }),
      );
      const spki = pub.export({ format: "der", type: "spki" });
      staticKey.publicKey = Buffer.from(spki.subarray(spki.length - 32));
      return keyId(staticKey.publicKey);
    })();

    crypto.createHash = ((alg: string, opt?: crypto.HashOptions) => {
      if (alg.toLowerCase() === "blake2s256") {
        throw new Error("Digest method not supported");
      }
      return origCreateHash.call(crypto, alg, opt);
    }) as typeof crypto.createHash;
    crypto.createHmac = ((alg: string, key: crypto.BinaryLike | crypto.KeyObject, opt?: Parameters<typeof crypto.createHmac>[2]) => {
      if (alg.toLowerCase() === "blake2s256") {
        throw new Error("Digest method not supported");
      }
      return origCreateHmac.call(crypto, alg, key, opt);
    }) as typeof crypto.createHmac;
    crypto.createCipheriv = ((alg: string, key: crypto.CipherKey, iv: crypto.BinaryLike | null, opt?: crypto.CipherGCMOptions) => {
      if (alg.toLowerCase() === "chacha20-poly1305") {
        throw new Error("Unknown cipher");
      }
      return origCreateCipheriv.call(crypto, alg as crypto.CipherGCMTypes, key, iv, opt);
    }) as typeof crypto.createCipheriv;
    crypto.createDecipheriv = ((alg: string, key: crypto.CipherKey, iv: crypto.BinaryLike | null, opt?: crypto.CipherGCMOptions) => {
      if (alg.toLowerCase() === "chacha20-poly1305") {
        throw new Error("Unknown cipher");
      }
      return origCreateDecipheriv.call(crypto, alg as crypto.CipherGCMTypes, key, iv, opt);
    }) as typeof crypto.createDecipheriv;

    try {
      expect(installElectronCryptoShim(crypto)).toBe(true);
      expect(matchesKeyId(staticKey.publicKey, nativeId)).toBe(true);
      const initiator = new NkInitiator({ remoteStatic: staticKey.publicKey });
      const responder = new NkResponder({ staticKey });
      responder.readMessage1(initiator.writeMessage1(Buffer.from("one")));
      const payload2 = initiator.readMessage2(responder.writeMessage2(Buffer.from("two")));
      expect(payload2.toString()).toBe("two");
      const sealed = initiator.complete.encrypt(Buffer.from("hello"));
      expect(responder.complete.decrypt(sealed).toString()).toBe("hello");
      const reply = responder.complete.encrypt(Buffer.from("world"));
      expect(initiator.complete.decrypt(reply).toString()).toBe("world");
    } finally {
      crypto.createHash = origCreateHash;
      crypto.createHmac = origCreateHmac;
      crypto.createCipheriv = origCreateCipheriv;
      crypto.createDecipheriv = origCreateDecipheriv;
    }
  });
});
