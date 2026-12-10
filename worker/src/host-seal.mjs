/**
 * A host's seal key (issue #1293, `INT-HOST-SEAL-KEY`): a secret value the console sends to a host's worker through
 * Valkey travels sealed to that host's own X25519 key, so Valkey only ever holds ciphertext. `node:crypto` alone.
 *
 *   The key        `host-seal.key` in the deployment folder: an X25519 private key (PKCS#8 PEM), mode 0600, owned by
 *                  the worker's account. Made at the worker's first start when absent, with an exclusive create that
 *                  never follows a link; a file whose owner, mode or type is wrong is refused (never used, never
 *                  replaced), and so is a link. Its public half (`sealKey`, base64url of the 32 raw bytes) and its id
 *                  (`sealKeyId`, the first 16 hex of the SHA-256 of those bytes) are published in the host's registry row.
 *   Sealing        (the console) an ephemeral X25519 pair per value; the shared secret through HKDF-SHA256, the salt the
 *                  ephemeral public key and then the host's, the info `pi-dispatch host seal v1`, to a 32-byte AES-256-GCM
 *                  key; a 12-byte random nonce; the additional data the request's `id`, `host`, key name, `op` and
 *                  `requestedAt`, so a sealed value opens only for the request it was made for, and only while it is
 *                  fresh (the host refuses a stamp older than a request's two minutes: no replay). `{ v: 1, keyId, epk, nonce, ct }`, `ct` the
 *                  ciphertext with its 16-byte tag after it.
 *   Opening        (the host) only with its own key id; any failure is `seal-invalid` and writes nothing. The value goes
 *                  to the `.env` writer and nowhere else: never a log, a result, an audit row or the registry.
 *
 * A rotated key (the file deleted, the worker started again) makes every value sealed to the old one refuse, and the
 * console seals again from the new row. Whoever can write Valkey can still publish another public key for a host and
 * read what the console then seals to it (`OQ-063`): the console pins the key id it saw and says when it changes.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";
import { HOST_LIMITS, SEAL_VERSION, sealedShape } from "./setup-contract.mjs";

export { SEAL_VERSION, sealedShape };
export const SEAL_INFO = "pi-dispatch host seal v1";
export const HOST_SEAL_KEY_FILE = "host-seal.key";
/** The longest value a sealed request carries, in UTF-8 bytes: a provider key's bound (`INT-CONSOLE-SETUP-HOST`). */
export const SEAL_VALUE_MAX = HOST_LIMITS.secretValueMax;
const TAG_BYTES = 16;
const NONCE_BYTES = 12;
const B64URL = /^[A-Za-z0-9_-]+$/;
/** Base64url without padding of `n` bytes is this many characters. */
const b64len = (n) => Math.ceil((n * 4) / 3);

/** A key id: the first 16 hex of the SHA-256 of the 32 raw public bytes. */
export const sealKeyIdOf = (raw) => createHash("sha256").update(raw).digest("hex").slice(0, 16);

/** The raw 32 bytes of an X25519 public key object. */
const rawPublic = (publicKey) => Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");

/** A published key read back: the raw 32 bytes, or null for anything that is not one. */
export function sealPublicKeyBytes(b64) {
	if (typeof b64 !== "string" || b64.length !== b64len(32) || !B64URL.test(b64)) return null;
	const raw = Buffer.from(b64, "base64url");
	return raw.length === 32 && raw.toString("base64url") === b64 ? raw : null;
}

export { parseSealKey } from "./host-registry.mjs";

/**
 * The additional data a sealed value is bound to: the request's id, its host, the key's name, the operation, and when the
 * console asked (`requestedAt`, the request's own stamp, in epoch ms). The time closes replay (security review of #1293
 * PR 5): a sealed request's job is removed as it ends, so its id is free again, and a writer of Valkey who copied it
 * could put it back weeks later under a fresh stamp and write the old value over a newer one. The stamp is in the tag,
 * so the copy keeps its old one, which the host refuses as older than a request's two minutes.
 */
function additionalData({ id, host, key, op, requestedAt }) {
	for (const v of [id, host, key, op]) if (typeof v !== "string" || v === "") throw Object.assign(new Error("seal binding incomplete"), { code: "SEAL_BINDING" });
	if (!Number.isSafeInteger(requestedAt) || requestedAt < 0) throw Object.assign(new Error("seal binding incomplete"), { code: "SEAL_BINDING" });
	return Buffer.from(JSON.stringify([SEAL_INFO, id, host, key, op, requestedAt]), "utf8");
}

function aesKey(shared, epkRaw, hostRaw) {
	return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([epkRaw, hostRaw]), Buffer.from(SEAL_INFO, "utf8"), 32));
}

/** Whether a shared secret is all zero (a low-order point): refused, since such a key holds nothing secret. */
const allZero = (buf) => buf.every((b) => b === 0);

/**
 * Seal `value` (a Buffer or a string) to a host's published key, for one request: `{ v, keyId, epk, nonce, ct }`. Throws
 * where the published key does not read or its id is not its own, or the binding is incomplete: nothing is sealed to a
 * key the console cannot vouch for.
 */
export function sealForHost({ sealKey, sealKeyId, binding, value, random = randomBytes }) {
	const hostRaw = sealPublicKeyBytes(sealKey);
	if (hostRaw === null || sealKeyIdOf(hostRaw) !== sealKeyId) throw Object.assign(new Error("the host's seal key does not read"), { code: "SEAL_KEY" });
	const plain = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
	if (plain.length === 0 || plain.length > SEAL_VALUE_MAX) throw Object.assign(new Error("a sealed value is 1 to 4096 bytes"), { code: "SEAL_VALUE" });
	const aad = additionalData(binding);
	const hostKey = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: sealKey }, format: "jwk" });
	const eph = generateKeyPairSync("x25519");
	const epkRaw = rawPublic(eph.publicKey);
	const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: hostKey });
	if (allZero(shared)) throw Object.assign(new Error("the host's seal key is a low-order point"), { code: "SEAL_KEY" });
	const key = aesKey(shared, epkRaw, hostRaw);
	const nonce = random(NONCE_BYTES);
	const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
	cipher.setAAD(aad);
	const ct = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
	shared.fill(0);
	key.fill(0);
	return { v: SEAL_VERSION, keyId: sealKeyId, epk: epkRaw.toString("base64url"), nonce: Buffer.from(nonce).toString("base64url"), ct: ct.toString("base64url") };
}

/**
 * Open a sealed value with this host's key, for the request it names: `{ value }` (a Buffer the caller zeroes once it
 * has written it), or `{ refusal: "seal-invalid" }` for anything else: another host's key id, a tag that does not verify
 * (a flipped byte, another request's, host's, key's or operation's binding), a low-order key, a shape that does not hold.
 * Never says which, and never carries the value or the key in an error.
 */
export function openSealed({ sealed, hostKey, binding }) {
	const refused = { refusal: "seal-invalid" };
	try {
		if (!hostKey || !sealedShape(sealed) || sealed.keyId !== hostKey.keyId) return refused;
		const aad = additionalData(binding);
		const epkRaw = sealPublicKeyBytes(sealed.epk);
		const epk = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: sealed.epk }, format: "jwk" });
		const shared = diffieHellman({ privateKey: hostKey.privateKey, publicKey: epk });
		if (allZero(shared)) return refused;
		const key = aesKey(shared, epkRaw, hostKey.publicRaw);
		shared.fill(0);
		const all = Buffer.from(sealed.ct, "base64url");
		const nonce = Buffer.from(sealed.nonce, "base64url");
		if (nonce.length !== NONCE_BYTES || all.length <= TAG_BYTES) return refused;
		const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
		decipher.setAAD(aad);
		decipher.setAuthTag(all.subarray(all.length - TAG_BYTES));
		const value = Buffer.concat([decipher.update(all.subarray(0, all.length - TAG_BYTES)), decipher.final()]);
		key.fill(0);
		all.fill(0);
		return { value };
	} catch {
		return refused;
	}
}

/**
 * The opener a host's operations hold (`host-operations.mjs` `seal`): this key's id, and `open(sealed, binding)` with it.
 * The private key stays inside this closure; nothing here prints or returns it.
 */
export function hostSealOpener(key) {
	return Object.freeze({ keyId: key.keyId, open: (sealed, binding) => openSealed({ sealed, hostKey: key, binding }) });
}

/** The key's facts for the registry row and the opener: `{ privateKey, publicRaw, sealKey, keyId }`. */
function keyFacts(privateKey) {
	const publicRaw = rawPublic(createPublicKey(privateKey));
	return { privateKey, publicRaw, sealKey: publicRaw.toString("base64url"), keyId: sealKeyIdOf(publicRaw) };
}

const flags = (fs, names) => names.reduce((n, name) => n | (fs.constants?.[name] ?? nodeFs.constants[name] ?? 0), 0);

/**
 * This host's seal key, `{ key, created }`, or `{ refusal }` with a closed word and nothing made:
 *   `unsupported`   a platform with no owner and mode to check (Windows): no key, so no sealed value reaches this host;
 *   `unsafe`        the file is a link, not a regular file, another account's, or readable or writable by others;
 *   `unreadable`    the file is there and does not read as an X25519 private key;
 *   `unwritable`    the file could not be made.
 * The file is read through a descriptor opened with O_NOFOLLOW and judged by that descriptor's own fstat, so what is
 * checked is what is read. It is never replaced: a refused key stays as it is for a person to look at.
 */
export function loadHostSealKey({ dir, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, generate = () => generateKeyPairSync("x25519").privateKey } = {}) {
	if (platform === "win32" || !Number.isInteger(uid)) return { refusal: "unsupported" };
	const path = join(dir, HOST_SEAL_KEY_FILE);
	const safe = (st) => st.isFile() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o077) === 0 && (st.mode & 0o400) !== 0;
	let st = null;
	try {
		st = fs.lstatSync(path);
	} catch (error) {
		if (error?.code !== "ENOENT") return { refusal: "unreadable" };
	}
	if (st === null) {
		// Absent: made once, exclusively, never through a link; a file that appeared meanwhile is read as it is, below.
		let fd;
		try {
			const made = generate();
			const pem = made.export({ type: "pkcs8", format: "pem" });
			fd = fs.openSync(path, flags(fs, ["O_WRONLY", "O_CREAT", "O_EXCL", "O_NOFOLLOW"]), 0o600);
			fs.writeFileSync(fd, pem);
			fs.fsyncSync?.(fd);
			fs.closeSync(fd);
			fd = undefined;
			const read = readKeyFile(path, { fs, safe });
			return read.refusal ? read : { key: read.key, created: true };
		} catch (error) {
			if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed already */ }
			if (error?.code !== "EEXIST") return { refusal: "unwritable" };
		}
		try { st = fs.lstatSync(path); } catch { return { refusal: "unreadable" }; }
	}
	if (st.isSymbolicLink() || !safe(st)) return { refusal: "unsafe" };
	const read = readKeyFile(path, { fs, safe, dev: st.dev, ino: st.ino });
	return read.refusal ? read : { key: read.key, created: false };
}

function readKeyFile(path, { fs, safe, dev = null, ino = null }) {
	let fd;
	try {
		fd = fs.openSync(path, flags(fs, ["O_RDONLY", "O_NOFOLLOW"]));
		const opened = fs.fstatSync(fd);
		if (!safe(opened) || (dev !== null && (opened.dev !== dev || opened.ino !== ino))) return { refusal: "unsafe" };
		if (opened.size > 4096) return { refusal: "unreadable" };
		const pem = fs.readFileSync(fd);
		let privateKey;
		try {
			privateKey = createPrivateKey({ key: pem, format: "pem" });
		} catch {
			return { refusal: "unreadable" };
		} finally {
			pem.fill(0);
		}
		if (privateKey.asymmetricKeyType !== "x25519") return { refusal: "unreadable" };
		return { key: keyFacts(privateKey) };
	} catch (error) {
		return { refusal: error?.code === "ELOOP" ? "unsafe" : "unreadable" };
	} finally {
		if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed already */ }
	}
}
