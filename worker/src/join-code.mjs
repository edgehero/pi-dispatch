/**
 * The code a new machine joins with (issue #1762, `INT-JOIN-CODE`): twelve signs, shown as `K7QX-9M2D-4TFA`, good for one read within an hour.
 *
 * TWO PARTS, FOR TWO QUESTIONS. The first four signs open one box in Valkey for one read: they are a user's name and password there, so they
 * cross the network. The other eight are the key of what is in the box and cross nothing: the box is sealed before it goes in and opened on
 * the new machine alone. Who listens along has the box and not its key.
 *
 * HOW MUCH THE KEY HOLDS. Eight signs of 32 are 40 bits, too few for a key by themselves, so each guess costs a scrypt of 128 MB
 * (`KDF`). At a thousand guesses a second, half of them all take about seventeen years. What such a guess would win is no more than what
 * the network gives anyway without TLS: the machine's own password crosses it at each connect, as every Valkey password does, so docs/multi-host.md
 * keeps saying that the network has to be one you trust.
 *
 * GUESSING THE FIRST PART takes a box away from who it was made for, and gives nothing: it is sealed, and the page says that it was used.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomInt, scrypt } from "node:crypto";

/** No 0, O, 1 or I: a code is read from a screen and typed at times. */
export const JOIN_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const JOIN_CODE_LENGTH = 12;
const OPENS = 4;
export const JOIN_TTL_MS = 60 * 60_000;
export const JOIN_BOX_PREFIX = "pi-dispatch:join:";
/** What a box may hold, in bytes: the triggers file and the projects are the most of it. */
export const JOIN_BOX_MAX = 4 * 1024 * 1024;
export const KDF = Object.freeze({ N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
const INFO = "pi-dispatch join v1";

export function newJoinCode(pick = randomInt) {
	let code = "";
	for (let i = 0; i < JOIN_CODE_LENGTH; i++) code += JOIN_ALPHABET[pick(JOIN_ALPHABET.length)];
	return code;
}
export const shownCode = (code) => code.match(/.{4}/g).join("-");

/** A code as a person gives it, in its two parts, or null. Small letters, spaces and missing dashes are taken. */
export function joinCodeOf(text) {
	const code = String(text ?? "").toUpperCase().replace(/[\s-]+/g, "");
	if (code.length !== JOIN_CODE_LENGTH || [...code].some((c) => !JOIN_ALPHABET.includes(c))) return null;
	const opens = code.slice(0, OPENS);
	return { opens, key: code.slice(OPENS), user: joinUserOf(opens), box: joinBoxOf(opens) };
}
export const joinUserOf = (opens) => `join-${opens.toLowerCase()}`;
export const joinBoxOf = (opens) => `${JOIN_BOX_PREFIX}${opens.toLowerCase()}`;

const keyOf = (key, salt) => new Promise((resolve, reject) => scrypt(key, salt, 32, KDF, (err, out) => (err ? reject(err) : resolve(out))));

/** The box as it lies in Valkey. The part that opens it is in the seal, so a box answers to its own code alone. */
export async function sealJoinBox(code, value, random = randomBytes) {
	const parts = joinCodeOf(code);
	const plain = Buffer.from(JSON.stringify(value), "utf8");
	if (parts === null || plain.length > JOIN_BOX_MAX) throw Object.assign(new Error(parts === null ? "not a join code" : "the settings are too large for a join box"), { code: "JOIN_BOX" });
	const salt = random(16), nonce = random(12);
	const key = await keyOf(parts.key, salt);
	const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
	cipher.setAAD(Buffer.from(`${INFO}:${parts.opens}`));
	const ct = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
	key.fill(0);
	return JSON.stringify({ v: 1, salt: salt.toString("base64url"), nonce: nonce.toString("base64url"), ct: ct.toString("base64url") });
}

/** What is in a box, or null for one that this code does not open. It never says which part was wrong. */
export async function openJoinBox(code, text) {
	const parts = joinCodeOf(code);
	try {
		const box = JSON.parse(text);
		if (parts === null || box?.v !== 1) return null;
		const [salt, nonce, ct] = [box.salt, box.nonce, box.ct].map((v) => Buffer.from(String(v), "base64url"));
		if (salt.length !== 16 || nonce.length !== 12 || ct.length <= 16) return null;
		const key = await keyOf(parts.key, salt);
		const open = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
		open.setAAD(Buffer.from(`${INFO}:${parts.opens}`));
		open.setAuthTag(ct.subarray(-16));
		const plain = Buffer.concat([open.update(ct.subarray(0, -16)), open.final()]);
		key.fill(0);
		return JSON.parse(plain.toString("utf8"));
	} catch {
		return null;
	}
}

/** A machine's own user in Valkey (`valkey-machines.mjs`). Here, since the client of every process asks it too. */
export const MACHINE_USER_RE = /^machine-[a-z0-9]{8}$/;
/** The name this process signs in to Valkey under, where that is a machine's own: the user in its `VALKEY_URL`. */
export function ownValkeyUser(url) {
	try { const user = decodeURIComponent(new URL(url).username); return MACHINE_USER_RE.test(user) ? user : null; } catch { return null; }
}
