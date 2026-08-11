/**
 * WearDash pairing crypto
 *
 * Pattern (magic-wormhole style): the watch shows a short one-time code; both
 * sides derive the SAME key from it (Argon2id) and meet on an ephemeral relay
 * channel whose id is a hash of the code. The relay only ever sees the channel
 * id and ciphertext — it cannot read secrets, configs, or anything else.
 *
 *   code (9 chars, unambiguous alphabet, ~44.6 bits)
 *   salt      = SHA-256("WearDashV1|" + code)[0..16]
 *   K         = Argon2id(code, salt, m = 32 MiB, t = 3, p = 1) → 32 bytes
 *   channelId = hex(SHA-256("weardash-channel|" + code))
 *   box       = base64(nonce(12) || ChaCha20-Poly1305-IETF(K, nonce, JSON))
 *
 * The watch app carries a Kotlin twin of this file; the two implementations
 * are locked together by shared interop test fixtures.
 */
import _sodium from 'libsodium-wrappers-sumo';

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 9;

const SALT_INFO = 'WearDashV1|';
const CHANNEL_INFO = 'weardash-channel|';
const ARGON2_MEM = 32 * 1024 * 1024; // 32 MiB
const ARGON2_OPS = 3;

async function sodium() {
  await _sodium.ready;
  return _sodium;
}

/** 9 random chars from the unambiguous alphabet. Display as XXX-XXX-XXX. */
export async function generateCode(): Promise<string> {
  const s = await sodium();
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[s.randombytes_uniform(CODE_ALPHABET.length)];
  }
  return code;
}

export function formatCode(code: string): string {
  return code.replace(/(.{3})(?=.)/g, '$1-');
}

/** Uppercases and strips separators — accepts `abc-def-ghj` etc. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z2-9]/g, '');
}

/** Argon2id key derivation — intentionally slow (offline brute-force cost). */
export async function deriveKey(code: string): Promise<Uint8Array> {
  const s = await sodium();
  const salt = s
    .crypto_hash_sha256(s.from_string(SALT_INFO + code))
    .slice(0, s.crypto_pwhash_SALTBYTES);
  return s.crypto_pwhash(
    32,
    s.from_string(code),
    salt,
    ARGON2_OPS,
    ARGON2_MEM,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
}

/** Public channel id — safe to share with the relay (one-way hash of the code). */
export async function channelId(code: string): Promise<string> {
  const s = await sodium();
  return s.to_hex(s.crypto_hash_sha256(s.from_string(CHANNEL_INFO + code)));
}

/** Encrypts a JSON-able value → base64(nonce || ciphertext). */
export async function seal(key: Uint8Array, payload: unknown): Promise<string> {
  const s = await sodium();
  const nonce = s.randombytes_buf(12);
  return sealWithNonce(key, payload, nonce);
}

/** Deterministic variant — tests and fixture generation only. */
export async function sealWithNonce(
  key: Uint8Array,
  payload: unknown,
  nonce: Uint8Array,
): Promise<string> {
  const s = await sodium();
  const ct = s.crypto_aead_chacha20poly1305_ietf_encrypt(
    s.from_string(JSON.stringify(payload)),
    null,
    null,
    nonce,
    key,
  );
  const box = new Uint8Array(nonce.length + ct.length);
  box.set(nonce);
  box.set(ct, nonce.length);
  return s.to_base64(box, s.base64_variants.ORIGINAL);
}

/** Decrypts base64(nonce || ciphertext) → parsed JSON. Throws on tamper. */
export async function open(key: Uint8Array, boxB64: string): Promise<unknown> {
  const s = await sodium();
  const box = s.from_base64(boxB64, s.base64_variants.ORIGINAL);
  const nonce = box.slice(0, 12);
  const ct = box.slice(12);
  const msg = s.crypto_aead_chacha20poly1305_ietf_decrypt(
    null,
    ct,
    null,
    nonce,
    key,
  );
  return JSON.parse(s.to_string(msg));
}
