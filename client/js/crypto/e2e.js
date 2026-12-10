/**
 * e2e.js  (Student 2)  --  BONUS FEATURE: symmetric end-to-end encryption
 * ------------------------------------------------------------------
 * Library: tweetnacl (standard, audited NaCl algorithms - no homemade cipher).
 *
 * 1. Key pair: each user has an X25519 key pair. It is derived from
 *    username + password (SHA-512 repeated 2000 times), so the SAME keys
 *    appear on every device the user logs in from -> history stays readable.
 *    The private (secret) key never leaves the phone.
 * 2. Key exchange: only PUBLIC keys are uploaded to the server (/api/keys).
 *    Phone A computes  shared = X25519(A.secret, B.public)
 *    Phone B computes  shared = X25519(B.secret, A.public)  -> the same 32 bytes.
 *    (Diffie-Hellman.) The shared key never passes through the server.
 * 3. Encryption: XSalsa20-Poly1305 (nacl.secretbox) with the shared key and a
 *    fresh random 24-byte nonce per message. Poly1305 also detects tampering.
 *    body sent = base64(nonce + ciphertext), with enc: true.
 *
 * Why not Web Crypto (AES-GCM)? crypto.subtle only works on https pages;
 * our phones open plain http://<laptop-ip>:3000, so we use tweetnacl.
 */
const E2E = (() => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const sharedCache = new Map();

  function toB64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function fromB64(text) {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** Same username + password -> same key pair on every device. */
  function deriveKeyPair(username, password) {
    let h = nacl.hash(encoder.encode('csen503-e2e|' + username.toLowerCase() + '|' + password));
    for (let i = 0; i < 2000; i++) h = nacl.hash(h); // slow down password guessing
    const kp = nacl.box.keyPair.fromSecretKey(h.slice(0, 32));
    return { publicKey: toB64(kp.publicKey), secretKey: toB64(kp.secretKey) };
  }

  /** Diffie-Hellman: my secret key + their public key -> shared symmetric key. */
  function sharedKey(theirPublicKey, mySecretKey) {
    const id = theirPublicKey + '|' + mySecretKey;
    if (!sharedCache.has(id)) sharedCache.set(id, nacl.box.before(fromB64(theirPublicKey), fromB64(mySecretKey)));
    return sharedCache.get(id);
  }

  function encrypt(text, theirPublicKey, mySecretKey) {
    const nonce = nacl.randomBytes(nacl.secretbox.nonceLength); // 24 random bytes
    const box = nacl.secretbox(encoder.encode(text), nonce, sharedKey(theirPublicKey, mySecretKey));
    const packed = new Uint8Array(nonce.length + box.length);
    packed.set(nonce);
    packed.set(box, nonce.length);
    return toB64(packed);
  }

  /** Returns the plain text, or null if it cannot be decrypted (wrong key / tampered). */
  function decrypt(b64, theirPublicKey, mySecretKey) {
    try {
      const packed = fromB64(b64);
      const nonce = packed.slice(0, nacl.secretbox.nonceLength);
      const box = packed.slice(nacl.secretbox.nonceLength);
      const plain = nacl.secretbox.open(box, nonce, sharedKey(theirPublicKey, mySecretKey));
      return plain ? decoder.decode(plain) : null;
    } catch (e) {
      return null;
    }
  }

  return { deriveKeyPair, encrypt, decrypt };
})();

window.E2E = E2E;
