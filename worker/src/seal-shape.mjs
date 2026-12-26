/** The shape of a value sealed to a machine's key (issue #1293 PR 5), a leaf both request contracts read. Only the machine's key opens one (`host-seal.mjs`). */
export const SEAL_VERSION = 1;
export const SEALED_VALUE_MAX = 4096;
const B64URL = /^[A-Za-z0-9_-]+$/;
const b64len = (n) => Math.ceil((n * 4) / 3);
/**
 * Whether `v` has a sealed value's shape: exactly `{ v, keyId, epk, nonce, ct }`, version 1, a 16-hex key id, a 32-byte
 * public key, a 12-byte nonce and a ciphertext of 1 to `secretValueMax` bytes with its 16-byte tag, each a string before
 * its pattern. The shape alone: only the host's key opens it (`host-seal.mjs`).
 */
export function sealedShape(v) {
	if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
	const names = Object.keys(v);
	if (names.length !== 5 || !["v", "keyId", "epk", "nonce", "ct"].every((k) => names.includes(k))) return false;
	if (v.v !== SEAL_VERSION || typeof v.keyId !== "string" || !/^[a-f0-9]{16}$/.test(v.keyId)) return false;
	if (typeof v.epk !== "string" || v.epk.length !== b64len(32) || !B64URL.test(v.epk)) return false;
	if (typeof v.nonce !== "string" || v.nonce.length !== b64len(12) || !B64URL.test(v.nonce)) return false;
	return typeof v.ct === "string" && B64URL.test(v.ct) && v.ct.length >= b64len(17) && v.ct.length <= b64len(16 + SEALED_VALUE_MAX);
}
