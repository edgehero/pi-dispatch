import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { tempDir } from "./helpers/temp-dir.mjs";
import { HOST_SEAL_KEY_FILE, SEAL_INFO, hostSealOpener, loadHostSealKey, openSealed, parseSealKey, sealForHost, sealKeyIdOf, sealPublicKeyBytes, sealedShape } from "../src/host-seal.mjs";
import { hostInputOf, sealedShape as contractShape } from "../src/setup-contract.mjs";

// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): a host's X25519 key at 0600 in its deployment folder, and a value the console
// seals to it for one request: an ephemeral key, HKDF-SHA256, AES-256-GCM, the request's id, host, key and op bound.

const uid = process.getuid();
const binding = { id: "a".repeat(32), host: "mini2", key: "WEBHOOK_SECRET", op: "env-set", requestedAt: 1_800_000_000_000 };
const keyDir = () => fs.realpathSync(tempDir("host-seal-"));
const made = (dir = keyDir()) => {
	const got = loadHostSealKey({ dir });
	assert.ok(got.key, JSON.stringify(got));
	return { dir, key: got.key, created: got.created };
};
const sealTo = (key, value = "hunter2-hunter2", over = {}) => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { ...binding, ...over }, value });

test("the key: made once at 0600 by an exclusive create, read back the same, its public half and id published as the row reads them", () => {
	const { dir, key, created } = made();
	assert.equal(created, true);
	const path = join(dir, HOST_SEAL_KEY_FILE);
	const st = fs.lstatSync(path);
	assert.equal(st.mode & 0o777, 0o600);
	assert.equal(st.uid, uid);
	assert.match(fs.readFileSync(path, "utf8"), /^-----BEGIN PRIVATE KEY-----\n/);
	const again = loadHostSealKey({ dir });
	assert.equal(again.created, false);
	assert.equal(again.key.keyId, key.keyId, "the same key at every start");
	assert.equal(key.sealKey.length, 43);
	assert.equal(key.keyId, sealKeyIdOf(sealPublicKeyBytes(key.sealKey)));
	assert.match(key.keyId, /^[a-f0-9]{16}$/);
	assert.deepEqual(parseSealKey(key.sealKey, key.keyId), { sealKey: key.sealKey, sealKeyId: key.keyId });
	assert.deepEqual(parseSealKey(key.sealKey, "0".repeat(16)), { sealKey: null, sealKeyId: null }, "an id that is not the key's own");
	assert.deepEqual(parseSealKey(`${key.sealKey}A`, key.keyId), { sealKey: null, sealKeyId: null });
	assert.deepEqual(parseSealKey(key.sealKey, [key.keyId]), { sealKey: null, sealKeyId: null }, "a string alone");
	assert.equal(loadHostSealKey({ dir, platform: "win32" }).refusal, "unsupported", "no owner and mode to check");
});

test("a round trip: sealed for one request, opened by its host alone, and the sealed form never holds the value", () => {
	const { key } = made();
	const sealed = sealTo(key);
	assert.ok(sealedShape(sealed) && contractShape(sealed));
	assert.deepEqual(Object.keys(sealed).sort(), ["ct", "epk", "keyId", "nonce", "v"]);
	assert.equal(sealed.keyId, key.keyId);
	assert.ok(!JSON.stringify(sealed).includes("hunter2"));
	const opened = openSealed({ sealed, hostKey: key, binding });
	assert.equal(opened.value.toString("utf8"), "hunter2-hunter2");
	assert.equal(hostSealOpener(key).open(sealed, binding).value.toString("utf8"), "hunter2-hunter2");
	assert.equal(hostSealOpener(key).keyId, key.keyId);
	// Each value has its own ephemeral key and nonce: two seals of one value share neither.
	const twice = sealTo(key);
	assert.notEqual(twice.epk, sealed.epk);
	assert.notEqual(twice.nonce, sealed.nonce);
	// The request carries it in the env-set apply's closed input, rebuilt field by field.
	assert.deepEqual(hostInputOf("env-set", { key: "WEBHOOK_SECRET", mode: "add", restart: "now", sealed }), { key: "WEBHOOK_SECRET", mode: "add", restart: "now", sealed });
	assert.equal(hostInputOf("env-set", { key: "WEBHOOK_SECRET", mode: "add", restart: "now", sealed: { ...sealed, value: "x" } }), null, "a field the shape does not hold");
	assert.equal(hostInputOf("env-set", { key: "WEBHOOK_SECRET", mode: "add", restart: "now", value: "hunter2" }), null, "never a value beside the mode");
	assert.equal(hostInputOf("env-set", { key: "GITLAB_TOKEN", mode: "add", restart: "now", appHook: true }), null, "appHook is WEBHOOK_SECRET's alone");
});

test("another host's key id, another request's binding and a flipped byte each refuse as seal-invalid", () => {
	const { key } = made();
	const other = made().key;
	const sealed = sealTo(key);
	assert.deepEqual(openSealed({ sealed, hostKey: other, binding }), { refusal: "seal-invalid" }, "another host's key");
	assert.deepEqual(openSealed({ sealed: { ...sealed, keyId: other.keyId }, hostKey: other, binding }), { refusal: "seal-invalid" }, "another host's key, its id claimed");
	assert.deepEqual(openSealed({ sealed: { ...sealed, keyId: other.keyId }, hostKey: key, binding }), { refusal: "seal-invalid" }, "the right key, but a value that names another key id: only its own id is opened");
	for (const [field, value] of [["id", "b".repeat(32)], ["host", "mini3"], ["key", "GITLAB_TOKEN"], ["op", "env-unset"], ["requestedAt", binding.requestedAt + 1]]) {
		assert.deepEqual(openSealed({ sealed, hostKey: key, binding: { ...binding, [field]: value } }), { refusal: "seal-invalid" }, `another ${field}`);
	}
	const flip = (b64, at) => {
		const raw = Buffer.from(b64, "base64url");
		raw[at] ^= 0x01;
		return raw.toString("base64url");
	};
	assert.deepEqual(openSealed({ sealed: { ...sealed, ct: flip(sealed.ct, 0) }, hostKey: key, binding }), { refusal: "seal-invalid" }, "a ciphertext byte");
	assert.deepEqual(openSealed({ sealed: { ...sealed, ct: flip(sealed.ct, Buffer.from(sealed.ct, "base64url").length - 1) }, hostKey: key, binding }), { refusal: "seal-invalid" }, "a tag byte");
	assert.deepEqual(openSealed({ sealed: { ...sealed, nonce: flip(sealed.nonce, 3) }, hostKey: key, binding }), { refusal: "seal-invalid" }, "a nonce byte");
	assert.deepEqual(openSealed({ sealed: { ...sealed, epk: flip(sealed.epk, 5) }, hostKey: key, binding }), { refusal: "seal-invalid" }, "an ephemeral key byte");
	assert.deepEqual(openSealed({ sealed: { ...sealed, epk: Buffer.alloc(32).toString("base64url") }, hostKey: key, binding }), { refusal: "seal-invalid" }, "a low-order key");
	assert.deepEqual(openSealed({ sealed: { ...sealed, v: 2 }, hostKey: key, binding }), { refusal: "seal-invalid" }, "another version");
	assert.deepEqual(openSealed({ sealed: { ...sealed, extra: 1 }, hostKey: key, binding }), { refusal: "seal-invalid" }, "a field the shape does not hold");
	assert.deepEqual(openSealed({ sealed, hostKey: null, binding }), { refusal: "seal-invalid" }, "a host with no key");
	// Sealing refuses a key whose id is not its own, and a binding that is not whole.
	assert.throws(() => sealForHost({ sealKey: key.sealKey, sealKeyId: other.keyId, binding, value: "x" }), { code: "SEAL_KEY" });
	assert.throws(() => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { ...binding, op: "" }, value: "x" }), { code: "SEAL_BINDING" });
	assert.throws(() => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { ...binding, requestedAt: undefined }, value: "x" }), { code: "SEAL_BINDING" }, "never sealed without the request's stamp");
	assert.throws(() => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding, value: "x".repeat(4097) }), { code: "SEAL_VALUE" });
	assert.equal(SEAL_INFO, "pi-dispatch host seal v1");
});

test("a key file of the wrong mode, owner or type, or a link, is refused and never used or replaced", () => {
	const pem = generateKeyPairSync("x25519").privateKey.export({ type: "pkcs8", format: "pem" });
	// Readable by the group: refused, and the file is as it was.
	const wide = keyDir();
	fs.writeFileSync(join(wide, HOST_SEAL_KEY_FILE), pem, { mode: 0o640 });
	fs.chmodSync(join(wide, HOST_SEAL_KEY_FILE), 0o640);
	assert.deepEqual(loadHostSealKey({ dir: wide }), { refusal: "unsafe" });
	assert.equal(fs.readFileSync(join(wide, HOST_SEAL_KEY_FILE), "utf8"), pem, "never replaced");
	assert.equal(fs.statSync(join(wide, HOST_SEAL_KEY_FILE)).mode & 0o777, 0o640, "never chmodded either");
	// Another account's (as this process sees it): refused.
	const theirs = keyDir();
	fs.writeFileSync(join(theirs, HOST_SEAL_KEY_FILE), pem, { mode: 0o600 });
	assert.deepEqual(loadHostSealKey({ dir: theirs, uid: uid + 1 }), { refusal: "unsafe" });
	// A link, to a good key file: refused, the link and its target untouched.
	const linked = keyDir();
	const target = join(keyDir(), "elsewhere.key");
	fs.writeFileSync(target, pem, { mode: 0o600 });
	fs.symlinkSync(target, join(linked, HOST_SEAL_KEY_FILE));
	assert.deepEqual(loadHostSealKey({ dir: linked }), { refusal: "unsafe" });
	assert.ok(fs.lstatSync(join(linked, HOST_SEAL_KEY_FILE)).isSymbolicLink(), "the link is not replaced");
	assert.equal(fs.readFileSync(target, "utf8"), pem);
	// A dangling link is no absent file: never created through.
	const dangling = keyDir();
	const nowhere = join(keyDir(), "made-here.key");
	fs.symlinkSync(nowhere, join(dangling, HOST_SEAL_KEY_FILE));
	assert.deepEqual(loadHostSealKey({ dir: dangling }), { refusal: "unsafe" });
	assert.equal(fs.existsSync(nowhere), false, "nothing written through the link");
	// A folder in its place, and a file that is not an X25519 key.
	const folder = keyDir();
	fs.mkdirSync(join(folder, HOST_SEAL_KEY_FILE));
	assert.deepEqual(loadHostSealKey({ dir: folder }), { refusal: "unsafe" });
	const junk = keyDir();
	fs.writeFileSync(join(junk, HOST_SEAL_KEY_FILE), "not a key\n", { mode: 0o600 });
	assert.deepEqual(loadHostSealKey({ dir: junk }), { refusal: "unreadable" });
	const ed = keyDir();
	fs.writeFileSync(join(ed, HOST_SEAL_KEY_FILE), generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
	assert.deepEqual(loadHostSealKey({ dir: ed }), { refusal: "unreadable" }, "another curve");
	assert.equal(fs.readFileSync(join(junk, HOST_SEAL_KEY_FILE), "utf8"), "not a key\n");
});

test("rotation: the key file deleted and the worker started again makes a new key; what was sealed to the old one refuses, the new row's opens", () => {
	const { dir, key } = made();
	const old = sealTo(key, "before-rotation");
	fs.rmSync(join(dir, HOST_SEAL_KEY_FILE));
	const fresh = loadHostSealKey({ dir });
	assert.equal(fresh.created, true);
	assert.notEqual(fresh.key.keyId, key.keyId);
	assert.deepEqual(openSealed({ sealed: old, hostKey: fresh.key, binding }), { refusal: "seal-invalid" });
	assert.equal(openSealed({ sealed: sealTo(fresh.key, "after-rotation"), hostKey: fresh.key, binding }).value.toString("utf8"), "after-rotation");
});
