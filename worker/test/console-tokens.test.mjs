import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	TOKEN_NAME_RE,
	TOKEN_PREFIX,
	TOKEN_ROLE_RE,
	TOKEN_ROLES,
	addToken,
	endAllSessions,
	findToken,
	hashToken,
	keptTokens,
	newToken,
	operatorCount,
	parseTokensFile,
	readTokensFile,
	requestGrantEnded,
	requestGrantOf,
	revokeToken,
	rotateToken,
	setRequestGrant,
	tokenNames,
	tokensFilePath,
	tokensFileProblem,
} from "../src/console-tokens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The console's tokens file (issue #640). Real files in a temp dir: the mode, owner and symlink refusals are about what
// the kernel reports, so a fake fs would only test the fake. Windows has no mode bits or uids to judge.
const posix = process.platform !== "win32";
const uid = posix ? process.getuid() : null;
const NOW = Date.UTC(2026, 9, 14, 12, 0, 0);
const now = () => NOW;

/** A deterministic random source: each call returns the next byte value repeated, so every token differs. */
function counter(start = 1) {
	let n = start;
	return (size) => Buffer.alloc(size, n++);
}

const H = (c) => c.repeat(64);
function fileText(tokens, extra = {}) {
	return JSON.stringify({ version: 1, generation: 0, tokens, ...extra });
}
function entry(name, role = "operator", sha256 = H("a")) {
	return { name, role, sha256, createdAt: "2026-10-01T00:00:00.000Z" };
}
function writePrivate(path, text) {
	fs.writeFileSync(path, text, { mode: 0o600 });
	fs.chmodSync(path, 0o600);
}

test("newToken is the prefix plus 32 random bytes as base64url, and hashToken is SHA-256 hex", () => {
	const token = newToken(() => Buffer.alloc(32, 7));
	assert.equal(token, `${TOKEN_PREFIX}${Buffer.alloc(32, 7).toString("base64url")}`);
	assert.equal(token.length, 4 + 43);
	assert.match(newToken(), /^pdc_[A-Za-z0-9_-]{43}$/);
	assert.equal(hashToken("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
	assert.deepEqual([...TOKEN_ROLES], ["operator", "viewer", "agent"]);
	assert.ok(TOKEN_NAME_RE.test("ops.rob-1") && !TOKEN_NAME_RE.test("-x") && !TOKEN_NAME_RE.test("A") && !TOKEN_NAME_RE.test("a".repeat(33)));
});

test("tokensFilePath resolves PI_CONSOLE_TOKENS_FILE, or console-tokens.json, against the deployment dir", () => {
	assert.equal(tokensFilePath({}, "/srv/dep"), "/srv/dep/console-tokens.json");
	assert.equal(tokensFilePath({ PI_CONSOLE_TOKENS_FILE: "  " }, "/srv/dep"), "/srv/dep/console-tokens.json");
	assert.equal(tokensFilePath({ PI_CONSOLE_TOKENS_FILE: "state/t.json" }, "/srv/dep"), "/srv/dep/state/t.json");
	assert.equal(tokensFilePath({ PI_CONSOLE_TOKENS_FILE: "/etc/pd/t.json" }, "/srv/dep"), "/etc/pd/t.json");
});

test("parseTokensFile accepts the v1 shape, reduces entries to four fields, and reads a missing generation as 0", () => {
	const parsed = parseTokensFile(JSON.stringify({ version: 1, tokens: [{ ...entry("rob"), extra: 1 }, entry("view", "viewer", H("b"))] }), "/t.json");
	assert.equal(parsed.version, 1);
	assert.equal(parsed.generation, 0);
	assert.deepEqual(parsed.tokens[0], entry("rob"));
	assert.equal(parsed.tokens[1].role, "viewer");
	assert.equal(parseTokensFile(fileText([], { generation: 7 }), "/t.json").generation, 7);
});

test("parseTokensFile refuses every malformed file with a sentence naming the path, and never quotes a hash", () => {
	const cases = [
		["{", /not valid JSON/],
		["[]", /must hold a JSON object/],
		[JSON.stringify({ version: 2, tokens: [] }), /has version 2, and this pi-dispatch reads only version 1/],
		[JSON.stringify({ tokens: [] }), /has no version/],
		[fileText([], { generation: -1 }), /generation/],
		[fileText([], { generation: 1.5 }), /generation/],
		[JSON.stringify({ version: 1 }), /no "tokens" list/],
		[fileText([null]), /entry 1 .* is not an object/],
		[fileText([entry("Bad Name")]), /has a name that is not/],
		[fileText([entry("rob"), entry("rob", "viewer", H("b"))]), /entry 2 .* repeats the name "rob"/],
		[fileText([entry("rob", "Admin")]), /role other than operator or viewer or agent, and not the shape of one/],
		[fileText([entry("rob", "Admin!")]), /role other than/],
		[fileText([entry("rob", 7)]), /role other than/],
		[fileText([entry("rob", "")]), /role other than/],
		[fileText([entry("rob", "a b")]), /role other than/],
		[fileText([entry("rob", "-x")]), /role other than/],
		[fileText([entry("rob", "7x")]), /role other than/],
		[fileText([entry("rob", `a${"b".repeat(32)}`)]), /role other than/],
		[fileText([{ ...entry("rob"), role: undefined }]), /role other than/],
		// A kept entry (issue #761) is judged as a known one is: its name, its secret and its date.
		[fileText([entry("Bad Name", "auditor")]), /has a name that is not/],
		[fileText([entry("aud", "auditor", "ABC")]), /sha256 that is not 64 lowercase hex/],
		[fileText([{ ...entry("aud", "auditor"), createdAt: "yesterday" }]), /createdAt that is not an ISO date/],
		// Names and secrets are unique across the known and the kept entries.
		[fileText([entry("rob"), entry("rob", "auditor", H("b"))]), /entry 2 .* repeats the name "rob"/],
		[fileText([entry("aud", "auditor", H("b")), entry("rob", "operator", H("b"))]), /entry 2 .* \("rob"\) has the same secret as another entry/],
		[fileText([entry("rob", "operator", H("b")), entry("aud", "auditor", H("b"))]), /entry 2 .* \("aud"\) has the same secret as another entry/],
		// A version this build does not read stays refused whole, whatever it holds (a narrowing field raises it).
		[JSON.stringify({ version: 2, tokens: [entry("aud", "auditor")] }), /has version 2, and this pi-dispatch reads only version 1/],
		[fileText([entry("rob", "operator", "ABC")]), /sha256 that is not 64 lowercase hex/],
		[fileText([entry("rob", "operator", H("A"))]), /sha256 that is not 64 lowercase hex/],
		[fileText([entry("rob"), entry("ann", "viewer", H("a"))]), /same secret as another entry/],
		[fileText([{ ...entry("rob"), createdAt: "yesterday" }]), /createdAt that is not an ISO date/],
	];
	for (const [text, re] of cases) {
		assert.throws(() => parseTokensFile(text, "/dep/console-tokens.json"), (e) => {
			assert.match(e.message, re);
			assert.match(e.message, /\/dep\/console-tokens\.json/);
			assert.doesNotMatch(e.message, /a{64}|b{64}/);
			return true;
		}, text);
	}
});

test("tokensFileProblem: a missing file, a symlink, a directory, a group-readable mode and another owner are each refused", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	assert.match(tokensFileProblem({ path, uid }), /does not exist; create the first operator with `pi-dispatch-console token add/);

	writePrivate(path, fileText([entry("rob")]));
	assert.equal(tokensFileProblem({ path, uid }), null);
	assert.equal(tokensFileProblem({ path }), null, "the default owner is this process");

	fs.chmodSync(path, 0o644);
	assert.match(tokensFileProblem({ path, uid }), /can be read or written by other accounts \(mode 644\); run `chmod 600 /);
	fs.chmodSync(path, 0o640);
	assert.match(tokensFileProblem({ path, uid }), /mode 640/);
	fs.chmodSync(path, 0o602);
	assert.match(tokensFileProblem({ path, uid }), /mode 602/);
	fs.chmodSync(path, 0o600);

	assert.match(tokensFileProblem({ path, uid: uid + 1 }), new RegExp(`owned by uid ${uid}, not by this account \\(uid ${uid + 1}\\)`));
	assert.equal(tokensFileProblem({ path, uid: null }), null, "null skips the owner check (no uid on Windows)");

	const link = join(dir, "link.json");
	fs.symlinkSync(path, link);
	assert.match(tokensFileProblem({ path: link, uid }), /is a symbolic link, and the console reads only a regular file/);

	const sub = join(dir, "sub");
	fs.mkdirSync(sub, { mode: 0o700 });
	assert.match(tokensFileProblem({ path: sub, uid }), /is not a regular file/);
});

test("readTokensFile returns the parsed file, or the refusal of the problem check or of the parser", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	assert.match(readTokensFile({ path, uid }).refusal, /does not exist/);
	writePrivate(path, fileText([entry("rob")], { generation: 3 }));
	const { file } = readTokensFile({ path, uid });
	assert.equal(file.generation, 3);
	assert.equal(file.tokens[0].name, "rob");
	fs.chmodSync(path, 0o644);
	assert.match(readTokensFile({ path, uid }).refusal, /chmod 600/);
	writePrivate(path, JSON.stringify({ version: 9, tokens: [] }));
	assert.match(readTokensFile({ path, uid }).refusal, /version 9/);
	const link = join(dir, "l.json");
	fs.symlinkSync(path, link);
	assert.match(readTokensFile({ path: link, uid }).refusal, /symbolic link/);
});

test("readTokensFile judges the OPEN descriptor too: a file swapped for a link after the lstat is refused", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const other = join(dir, "other.json");
	writePrivate(path, fileText([entry("rob")]));
	writePrivate(other, fileText([entry("evil")]));
	// The lstat sees the regular file; between it and the open, the name becomes a link.
	const racing = {
		...fs,
		lstatSync(p) {
			const st = fs.lstatSync(p);
			fs.rmSync(path);
			fs.symlinkSync(other, path);
			return st;
		},
	};
	const read = readTokensFile({ path, fs: racing, uid });
	assert.match(read.refusal, /symbolic link/);
	// And a mode change between the lstat and the open is caught by the fstat.
	fs.rmSync(path);
	writePrivate(path, fileText([entry("rob")]));
	const loosening = {
		...fs,
		lstatSync(p) {
			const st = fs.lstatSync(p);
			fs.chmodSync(path, 0o644);
			return st;
		},
	};
	assert.match(readTokensFile({ path, fs: loosening, uid }).refusal, /mode 644/);
});

test("findToken returns the right entry among several, null for an unknown or non-string token, and checks every entry", () => {
	const tokens = ["pdc_one", "pdc_two", "pdc_three"];
	const file = { version: 1, generation: 0, tokens: tokens.map((t, i) => entry(`n${i}`, i === 1 ? "viewer" : "operator", hashToken(t))) };
	assert.equal(findToken(file, "pdc_one").name, "n0");
	assert.equal(findToken(file, "pdc_two").name, "n1");
	assert.equal(findToken(file, "pdc_three").name, "n2");
	assert.equal(findToken(file, "pdc_four"), null);
	assert.equal(findToken(file, ""), null);
	assert.equal(findToken(file, undefined), null);
	assert.equal(findToken(file, 42), null);
	assert.equal(findToken(null, "pdc_one"), null);
	// A corrupt entry in memory compares as a zero digest and never throws or matches.
	assert.equal(findToken({ tokens: [{ name: "x", sha256: "zz" }, entry("ok", "operator", hashToken("pdc_ok"))] }, "pdc_ok").name, "ok");

	// No early exit: the digest of every entry is compared even when the first one matches.
	let reads = 0;
	const counting = tokens.map((t, i) => {
		const e = entry(`n${i}`, "operator", hashToken(t));
		return Object.defineProperty({ ...e }, "sha256", { get: () => (reads++, e.sha256), enumerable: true });
	});
	assert.equal(findToken({ tokens: counting }, "pdc_one").name, "n0");
	assert.ok(reads >= 3, `every entry was read (${reads})`);
});

test("operatorCount counts operator entries only", () => {
	assert.equal(operatorCount({ tokens: [entry("a"), entry("b", "viewer", H("b")), entry("c", "operator", H("c"))] }), 2);
	assert.equal(operatorCount({ tokens: [] }), 0);
	assert.equal(operatorCount(null), 0);
});

test("addToken creates the file at 0600, returns the plaintext once, and the stored hash finds it", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const random = counter();
	const added = addToken({ path, name: "rob", role: "operator", now, random, uid });
	assert.match(added.token, /^pdc_[A-Za-z0-9_-]{43}$/);
	assert.deepEqual(added.entry, { name: "rob", role: "operator", sha256: hashToken(added.token), createdAt: new Date(NOW).toISOString() });
	assert.equal(fs.statSync(path).mode & 0o777, 0o600);
	const text = fs.readFileSync(path, "utf8");
	assert.doesNotMatch(text, new RegExp(added.token.slice(4)), "the plaintext is never stored");
	const { file } = readTokensFile({ path, uid });
	assert.deepEqual(file, { version: 1, generation: 0, tokens: [added.entry] });
	assert.equal(findToken(file, added.token).name, "rob");

	const viewer = addToken({ path, name: "view", role: "viewer", now, random, uid });
	assert.notEqual(viewer.token, added.token);
	assert.equal(readTokensFile({ path, uid }).file.tokens.length, 2);
	assert.deepEqual(fs.readdirSync(dir).sort(), ["console-tokens.json"], "no tmp file is left behind");
});

test("addToken refuses a bad name, a bad role, an existing name, a symlinked or loose file, and writes nothing", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const random = counter();
	assert.match(addToken({ path, name: "Rob!", role: "operator", now, random, uid }).invalid, /a token name is 1 to 32 characters/);
	assert.match(addToken({ path, name: "rob", role: "root", now, random, uid }).invalid, /role is operator or viewer/);
	assert.equal(fs.existsSync(path), false);

	addToken({ path, name: "rob", role: "operator", now, random, uid });
	const before = fs.readFileSync(path, "utf8");
	assert.match(addToken({ path, name: "rob", role: "viewer", now, random, uid }).invalid, /a token named "rob" already exists; give it a new secret with `pi-dispatch-console token rotate --name rob`/);
	assert.equal(fs.readFileSync(path, "utf8"), before);

	fs.chmodSync(path, 0o644);
	assert.match(addToken({ path, name: "ann", role: "viewer", now, random, uid }).invalid, /chmod 600.*Nothing was written/);
	assert.equal(fs.readFileSync(path, "utf8"), before);
	fs.chmodSync(path, 0o600);

	assert.match(addToken({ path, name: "ann", role: "viewer", now, random, uid: uid + 1 }).invalid, /owned by uid/);

	const link = join(dir, "link.json");
	fs.symlinkSync(path, link);
	assert.match(addToken({ path: link, name: "ann", role: "viewer", now, random, uid }).invalid, /symbolic link/);
	assert.equal(fs.readFileSync(path, "utf8"), before);

	const dangling = join(dir, "dangling.json");
	fs.symlinkSync(join(dir, "nowhere.json"), dangling);
	assert.match(addToken({ path: dangling, name: "ann", role: "viewer", now, random, uid }).invalid, /symbolic link/);
	assert.equal(fs.existsSync(join(dir, "nowhere.json")), false, "a dangling link is never written through");

	assert.match(addToken({ path: join(dir, "missing-dir", "t.json"), name: "ann", role: "viewer", now, random, uid }).invalid, /could not be written \(ENOENT/);
	assert.deepEqual(fs.readdirSync(dir).sort(), ["console-tokens.json", "dangling.json", "link.json"]);
});

test("a write refuses when another writer changed the file after it was read, and leaves no tmp file", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	addToken({ path, name: "rob", role: "operator", now, random: counter(), uid });
	const racing = {
		...fs,
		chmodSync(p, m) {
			fs.chmodSync(p, m);
			if (p.endsWith(".tmp")) {
				const f = JSON.parse(fs.readFileSync(path, "utf8"));
				f.generation = 99;
				writePrivate(path, JSON.stringify(f));
			}
		},
	};
	assert.match(endAllSessions({ path, fs: racing, random: counter(50), uid }).invalid, /changed while this change was being made.*Run the command again/);
	assert.equal(JSON.parse(fs.readFileSync(path, "utf8")).generation, 99, "the other writer's change stands");
	assert.deepEqual(fs.readdirSync(dir), ["console-tokens.json"]);
});

test("a write compares against the very text it parsed: another writer's change right after that read is refused, not lost", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	addToken({ path, name: "rob", role: "operator", now, random: counter(), uid });
	// The other command writes right after the judged read (through the descriptor) returns. A second read of the path
	// for `before` would see this write, and the stale `next` would then pass the pre-rename re-check and erase it.
	let raced = false;
	const racing = {
		...fs,
		readFileSync(p, ...rest) {
			const text = fs.readFileSync(p, ...rest);
			if (typeof p === "number" && !raced) {
				raced = true;
				const f = JSON.parse(text);
				f.tokens.push(entry("ann", "viewer", H("b")));
				writePrivate(path, JSON.stringify(f));
			}
			return text;
		},
	};
	assert.match(revokeToken({ path, name: "rob", fs: racing, random: counter(50), uid }).invalid, /changed while this change was being made/);
	assert.ok(raced, "the race ran");
	assert.deepEqual(readTokensFile({ path, uid }).file.tokens.map((t) => t.name), ["rob", "ann"], "the other writer's token stands, and rob was not revoked over it");
	assert.deepEqual(fs.readdirSync(dir), ["console-tokens.json"]);
});

test("revokeToken removes the named entry; an unknown name or a missing file is refused", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	assert.match(revokeToken({ path, name: "rob", uid }).invalid, /does not exist, so there is nothing to change/);
	const random = counter();
	const rob = addToken({ path, name: "rob", role: "operator", now, random, uid });
	const ann = addToken({ path, name: "ann", role: "viewer", now, random, uid });
	assert.match(revokeToken({ path, name: "bob", uid }).invalid, /there is no token named "bob"/);
	assert.deepEqual(revokeToken({ path, name: "ann", random, uid }), { ok: true });
	const { file } = readTokensFile({ path, uid });
	assert.deepEqual(file.tokens.map((t) => t.name), ["rob"]);
	assert.equal(findToken(file, ann.token), null);
	assert.equal(findToken(file, rob.token).name, "rob");
	assert.equal(fs.statSync(path).mode & 0o777, 0o600);
});

test("rotateToken gives the name a new secret and keeps its role; the old token stops matching", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const random = counter();
	const old = addToken({ path, name: "view", role: "viewer", now, random, uid });
	const later = () => NOW + 60000;
	const rotated = rotateToken({ path, name: "view", now: later, random, uid });
	assert.notEqual(rotated.token, old.token);
	assert.deepEqual(rotated.entry, { name: "view", role: "viewer", sha256: hashToken(rotated.token), createdAt: new Date(NOW + 60000).toISOString() });
	const { file } = readTokensFile({ path, uid });
	assert.equal(findToken(file, old.token), null);
	assert.equal(findToken(file, rotated.token).name, "view");
	assert.match(rotateToken({ path, name: "nobody", now, random, uid }).invalid, /there is no token named "nobody"/);
	assert.match(rotateToken({ path: join(dir, "absent.json"), name: "view", now, random, uid }).invalid, /does not exist/);
});

test("endAllSessions bumps the generation and keeps every token", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const random = counter();
	const rob = addToken({ path, name: "rob", role: "operator", now, random, uid });
	assert.deepEqual(endAllSessions({ path, random, uid }), { ok: true, generation: 1 });
	assert.deepEqual(endAllSessions({ path, random, uid }), { ok: true, generation: 2 });
	const { file } = readTokensFile({ path, uid });
	assert.equal(file.generation, 2);
	assert.equal(findToken(file, rob.token).name, "rob");
	assert.match(endAllSessions({ path: join(dir, "absent.json"), uid }).invalid, /does not exist/);
});

test("the file the writers produce parses back to exactly what was written", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	addToken({ path, name: "rob", role: "operator", now, random: counter(), uid });
	const text = fs.readFileSync(path, "utf8");
	assert.ok(text.endsWith("}\n"));
	const raw = JSON.parse(text);
	assert.deepEqual(Object.keys(raw), ["version", "generation", "tokens"]);
	assert.deepEqual(parseTokensFile(text, path), raw);
});

test("browser setup token writes compare the preview and revoke only the exact viewer incarnation", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-setup-");
	const path = join(dir, "console-tokens.json");
	const random = counter();
	addToken({ path, name: "operator", role: "operator", now, random, uid });
	const before = fs.readFileSync(path, "utf8");
	const viewer = addToken({ path, name: "observer", role: "viewer", expect: before, now, random, uid });
	assert.ok(viewer.entry);
	assert.match(addToken({ path, name: "second", role: "viewer", expect: before, now, random, uid }).invalid, /changed after preview/);
	assert.equal(readTokensFile({ path, uid }).file.tokens.some(t => t.name === "second"), false);
	const expected = fs.readFileSync(path, "utf8");
	rotateToken({ path, name: "observer", now, random, uid });
	assert.match(revokeToken({ path, name: "observer", expect: expected, identity: viewer.entry, random, uid }).invalid, /changed after preview/);
	assert.match(revokeToken({ path, name: "observer", identity: viewer.entry, random, uid }).invalid, /replacement was not revoked/);
	const current = readTokensFile({ path, uid }).file.tokens.find(t => t.name === "observer");
	assert.ok(revokeToken({ path, name: "observer", identity: current, random, uid }).ok);
	assert.equal(readTokensFile({ path, uid }).file.tokens.some(t => t.name === "observer"), false);
	assert.ok(fs.readdirSync(dir).every(name => !name.endsWith(".tmp")));
});

// Issue #761: what a later release writes into a version-1 file. An entry whose role this build does not know is KEPT
// apart from `tokens` (it signs in nowhere here), a known entry's other fields and the file's other keys are carried,
// and every writer writes all of it back.

/**
 * A file a later release wrote: a known operator with a field of its own, a role this build does not know, more keys.
 * The carried top-level key is a neutral one (a key that would narrow who may sign in raises `version`, see the header).
 */
function laterFile() {
	const auditor = { name: "aud", role: "auditor", sha256: hashToken("pdc_aud"), createdAt: "2026-10-02T00:00:00.000Z", scope: ["runs"] };
	const rob = { ...entry("rob", "operator", hashToken("pdc_rob")), note: "on call" };
	// `__proto__` as a JSON key is an own key of the parsed object: carried as one, never as a prototype.
	const text = `{"version":1,"generation":2,"tokens":[${JSON.stringify(rob)},${JSON.stringify(auditor)}],"note":{"text":"kept as written"},"__proto__":{"polluted":true}}`;
	return { text, auditor, rob };
}

test("TOKEN_ROLE_RE: every role this build knows has the shape a later role keeps", () => {
	for (const role of TOKEN_ROLES) assert.match(role, TOKEN_ROLE_RE, role);
	assert.equal(String(TOKEN_ROLE_RE), String(/^[a-z][a-z0-9-]{0,31}$/));
});

test("parseTokensFile keeps an entry of a role it does not know apart from tokens, and carries other fields and keys", () => {
	const { text, auditor } = laterFile();
	const parsed = parseTokensFile(text, "/t.json");
	assert.deepEqual(parsed.tokens, [entry("rob", "operator", hashToken("pdc_rob"))], "tokens holds the known entries, four fields each");
	assert.deepEqual(parsed.carry.kept, [auditor], "the kept entry as written");
	assert.deepEqual(parsed.carry.extras, { rob: { note: "on call" } });
	assert.deepEqual(Object.keys(parsed.carry.top), ["note", "__proto__"]);
	assert.deepEqual(parsed.carry.top.note, { text: "kept as written" });
	assert.equal(Object.getPrototypeOf(parsed.carry.top), Object.prototype, "a carried __proto__ key is an own key");
	assert.equal({}.polluted, undefined);
	// No reader of `tokens` meets it: it signs in by no secret, counts as no operator, and is named by the helpers only.
	assert.equal(findToken(parsed, "pdc_aud"), null);
	assert.equal(findToken(parsed, "pdc_rob").name, "rob");
	assert.equal(operatorCount(parseTokensFile(fileText([entry("rob"), entry("boss", "superoperator", H("b"))]), "/t.json")), 1);
	assert.deepEqual(keptTokens(parsed), [auditor]);
	assert.deepEqual(tokenNames(parsed), ["rob", "aud"]);
	// Nothing to carry: no `carry` at all, so the parsed shape is exactly what it always was.
	const plain = parseTokensFile(fileText([entry("rob")]), "/t.json");
	assert.deepEqual(plain, { version: 1, generation: 0, tokens: [entry("rob")] });
	assert.deepEqual([keptTokens(plain), tokenNames(plain), keptTokens(null), tokenNames(null)], [[], ["rob"], [], []]);
});

test("a file with nothing to carry is written byte for byte as before", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const added = addToken({ path, name: "rob", role: "operator", now, random: counter(), uid });
	const exact = (generation) => `{\n  "version": 1,\n  "generation": ${generation},\n  "tokens": [\n    {\n      "name": "rob",\n      "role": "operator",\n      "sha256": "${hashToken(added.token)}",\n      "createdAt": "2026-10-14T12:00:00.000Z"\n    }\n  ]\n}\n`;
	assert.equal(fs.readFileSync(path, "utf8"), exact(0));
	endAllSessions({ path, random: counter(9), uid });
	assert.equal(fs.readFileSync(path, "utf8"), exact(1));
});

test("every writer writes back the kept entries, the carried fields and the carried keys", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const { text, auditor } = laterFile();
	writePrivate(path, text);
	const random = counter();
	const carried = (what) => {
		const raw = JSON.parse(fs.readFileSync(path, "utf8"));
		assert.deepEqual(raw.tokens.find((t) => t.name === "aud"), auditor, `${what}: the kept entry, as written`);
		assert.equal(raw.tokens.at(-1).name, "aud", `${what}: kept entries are written after the known ones`);
		assert.deepEqual(raw.note, { text: "kept as written" }, `${what}: a carried key`);
		assert.ok(Object.hasOwn(raw, "__proto__") && raw.__proto__.polluted === true, `${what}: a carried __proto__ key`);
		return raw;
	};
	const ann = addToken({ path, name: "ann", role: "viewer", now, random, uid });
	assert.ok(ann.entry, ann.invalid);
	assert.equal(carried("add").tokens.find((t) => t.name === "rob").note, "on call");
	const rotated = rotateToken({ path, name: "rob", now, random, uid });
	const rob = carried("rotate").tokens.find((t) => t.name === "rob");
	assert.deepEqual(rob, { ...rotated.entry, note: "on call" }, "a rotated entry keeps its carried fields after its four");
	assert.ok(revokeToken({ path, name: "ann", random, uid }).ok);
	carried("revoke");
	assert.equal(endAllSessions({ path, random, uid }).generation, 3);
	assert.deepEqual(carried("end-all").tokens.map((t) => t.name), ["rob", "aud"]);
	const { file } = readTokensFile({ path, uid });
	assert.equal(findToken(file, rotated.token).name, "rob");
	assert.equal(findToken(file, "pdc_aud"), null);
});

test("writers and a kept entry: add refuses its name, rotate refuses it, revoke removes it and its fields go with an entry", { skip: !posix }, () => {
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	const { text } = laterFile();
	writePrivate(path, text);
	const random = counter();
	const before = fs.readFileSync(path, "utf8");
	assert.match(addToken({ path, name: "aud", role: "viewer", now, random, uid }).invalid, /a token named "aud" already exists, with the role `auditor` that this pi-dispatch-console does not know; choose another name/);
	assert.match(rotateToken({ path, name: "aud", now, random, uid }).invalid, /the token "aud" cannot be rotated here: its role `auditor` is not one this pi-dispatch-console knows; rotate it with the release that added that role, or revoke it/);
	// The setup page's undo names the viewer it made: a kept entry never matches it.
	assert.match(revokeToken({ path, name: "aud", identity: { sha256: hashToken("pdc_aud"), createdAt: "2026-10-02T00:00:00.000Z", role: "viewer" }, random, uid }).invalid, /the viewer entry changed/);
	assert.equal(fs.readFileSync(path, "utf8"), before, "nothing was written");
	assert.deepEqual(revokeToken({ path, name: "aud", random, uid }), { ok: true });
	assert.deepEqual(readTokensFile({ path, uid }).file.carry.kept, []);
	// Revoking a known entry takes its carried fields with it: the same name added again does not inherit them.
	assert.ok(revokeToken({ path, name: "rob", random, uid }).ok);
	assert.ok(addToken({ path, name: "rob", role: "operator", now, random, uid }).entry);
	const raw = JSON.parse(fs.readFileSync(path, "utf8"));
	assert.equal(Object.hasOwn(raw.tokens[0], "note"), false);
	assert.deepEqual(raw.note, { text: "kept as written" }, "the top-level keys stay");
});

test("a known entry's own `__proto__` field is carried as an own key, pollutes nothing, and is written back", { skip: !posix }, () => {
	// In JSON text `__proto__` is an ordinary key, and JSON.parse makes it an own key of the entry. Assigned onto a plain
	// object it would set that object's prototype instead: the field would vanish from the carry and the entry's carried
	// object would answer for keys it does not hold.
	const rob = entry("rob", "operator", hashToken("pdc_rob"));
	const text = `{"version":1,"generation":0,"tokens":[${JSON.stringify(rob).slice(0, -1)},"__proto__":{"polluted":true}}]}`;
	const parsed = parseTokensFile(text, "/t.json");
	assert.deepEqual(parsed.tokens, [rob]);
	const extra = parsed.carry.extras.rob;
	assert.deepEqual(Object.keys(extra), ["__proto__"]);
	assert.ok(Object.hasOwn(extra, "__proto__"), "an own key");
	assert.deepEqual(extra.__proto__, { polluted: true });
	assert.equal(Object.getPrototypeOf(extra), Object.prototype, "the carried object's prototype is untouched");
	assert.equal(extra.polluted, undefined);
	assert.equal({}.polluted, undefined);
	const dir = tempDir("pd-ctok-");
	const path = join(dir, "console-tokens.json");
	writePrivate(path, text);
	assert.equal(endAllSessions({ path, random: counter(), uid }).generation, 1);
	const written = JSON.parse(fs.readFileSync(path, "utf8")).tokens[0];
	assert.ok(Object.hasOwn(written, "__proto__") && written.__proto__.polluted === true, "written back as the field it was");
});

test("a worker-written fleet-chat token: kept, so a console that does not know the role signs nobody in; made anew in place, never over a person's token, and withdrawn (#1191)", async () => {
	const { WORKER_TOKEN_ROLES, mintWorkerToken, withdrawWorkerToken } = await import("../src/console-tokens.mjs");
	assert.deepEqual(WORKER_TOKEN_ROLES, ["fleet-chat"]);
	assert.ok(!TOKEN_ROLES.includes("fleet-chat"), "never a role this build signs in");
	const dir = tempDir("tokens-worker-");
	const path = join(dir, "console-tokens.json");
	assert.deepEqual(withdrawWorkerToken({ path, name: "fleet-chat", role: "fleet-chat" }), { ok: true, removed: false }, "a missing file holds none");
	const first = mintWorkerToken({ path, name: "fleet-chat", role: "fleet-chat" });
	assert.match(first.token, /^pdc_/);
	let file = parseTokensFile(fs.readFileSync(path, "utf8"), path);
	assert.deepEqual(file.tokens, [], "no token a person signs in with");
	assert.deepEqual(file.carry.kept.map((t) => [t.name, t.role]), [["fleet-chat", "fleet-chat"]]);
	assert.equal(fs.statSync(path).mode & 0o777, 0o600);
	const second = mintWorkerToken({ path, name: "fleet-chat", role: "fleet-chat" });
	file = parseTokensFile(fs.readFileSync(path, "utf8"), path);
	assert.equal(file.carry.kept.length, 1, "made anew in place");
	assert.notEqual(file.carry.kept[0].sha256, first.entry.sha256);
	assert.equal(file.carry.kept[0].sha256, second.entry.sha256);
	assert.match(mintWorkerToken({ path, name: "fleet-chat", role: "operator" }).invalid, /only tokens of the role fleet-chat/);
	assert.equal(addToken({ path, name: "ops", role: "operator" }).entry.role, "operator");
	assert.match(mintWorkerToken({ path, name: "ops", role: "fleet-chat" }).invalid, /a person's token is named "ops"/);
	assert.deepEqual(withdrawWorkerToken({ path, name: "fleet-chat", role: "fleet-chat" }), { ok: true, removed: true });
	file = parseTokensFile(fs.readFileSync(path, "utf8"), path);
	assert.deepEqual([file.tokens.map((t) => t.name), file.carry?.kept ?? []], [["ops"], []], "the person's token stays");
	assert.deepEqual(withdrawWorkerToken({ path, name: "ops", role: "fleet-chat" }), { ok: true, removed: false }, "never a person's");
});

// ---- the grant of an agent token to handle requests for a person (issue #1736) ----

const DAY = 86_400_000;
const isoAt = (ms) => new Date(ms).toISOString();
const GRANT = { projects: ["shop"], actions: ["withdraw"], answersADay: null, usdADay: null, ownerDecisions: false, until: isoAt(NOW + 30 * DAY), by: "rob", at: isoAt(NOW) };
/** A tokens file with an operator, an agent and a viewer, `extra` on the agent's entry. */
function grantFile(extra = {}, tokens = null) {
	return parseTokensFile(fileText(tokens ?? [entry("rob"), { ...entry("bot", "agent", H("b")), ...extra }, entry("eve", "viewer", H("c"))]), "/t.json");
}

test("requestGrantOf reads a whole grant of an agent token, and nothing where there is none", () => {
	assert.deepEqual(requestGrantOf(grantFile({ requestGrant: GRANT }), "bot"), GRANT);
	assert.equal(requestGrantOf(grantFile(), "bot"), null);
	assert.equal(requestGrantOf(grantFile({ requestGrant: GRANT }), "nobody"), null);
	assert.equal(requestGrantOf(null, "bot"), null);
	const full = { ...GRANT, actions: ["withdraw", "answer", "report", "tick"], answersADay: 10, usdADay: 20, ownerDecisions: true };
	assert.deepEqual(requestGrantOf(grantFile({ requestGrant: full }), "bot"), full);
});

test("a grant that is not exactly one this release writes is no grant at all", () => {
	const bad = {
		"no object": "all", list: [GRANT], "no projects": { ...GRANT, projects: [] }, "every project": { ...GRANT, projects: ["*"] }, "a project twice": { ...GRANT, projects: ["shop", "shop"] },
		"a reserved project": { ...GRANT, projects: ["_other"] }, "a new action": { ...GRANT, actions: ["withdraw", "approve"] }, "an action twice": { ...GRANT, actions: ["withdraw", "withdraw"] },
		"answers without a limit": { ...GRANT, actions: ["answer"] }, "answers without dollars": { ...GRANT, actions: ["answer"], answersADay: 10 }, "no answers a day": { ...GRANT, actions: ["answer"], answersADay: 0, usdADay: 20 },
		"half an answer": { ...GRANT, actions: ["answer"], answersADay: 1.5, usdADay: 20 }, "dollars below zero": { ...GRANT, actions: ["answer"], answersADay: 1, usdADay: -1 }, "dollars as text": { ...GRANT, actions: ["answer"], answersADay: 1, usdADay: "20" },
		"no tick": { ...GRANT, ownerDecisions: "yes" }, "no end": { ...GRANT, until: null }, "an end in words": { ...GRANT, until: "never" }, "more than 90 days": { ...GRANT, until: isoAt(NOW + 91 * DAY) }, "an end before it began": { ...GRANT, until: isoAt(NOW - 1) },
		"nobody gave it": { ...GRANT, by: null }, "no start": { ...GRANT, at: "yesterday" },
		// A rule a later release adds could narrow it, and this one would not know: no grant is the narrower reading.
		"a rule of a later release": { ...GRANT, onlyBefore: "18:00" },
	};
	for (const [what, grant] of Object.entries(bad)) assert.equal(requestGrantOf(grantFile({ requestGrant: grant }), "bot"), null, what);
	for (const key of Object.keys(GRANT)) assert.equal(requestGrantOf(grantFile({ requestGrant: Object.fromEntries(Object.entries(GRANT).filter(([k]) => k !== key)) }), "bot"), null, `without ${key}`);
});

test("a grant counts on an agent's entry alone, and while the person who gave it still changes things here", () => {
	assert.equal(requestGrantOf(grantFile({}, [entry("rob"), { ...entry("eve", "viewer", H("c")), requestGrant: GRANT }]), "eve"), null, "a viewer's");
	assert.equal(requestGrantOf(grantFile({}, [{ ...entry("rob"), requestGrant: GRANT }]), "rob"), null, "an operator's");
	assert.equal(requestGrantOf(grantFile({}, [entry("ann"), { ...entry("bot", "agent", H("b")), requestGrant: GRANT }]), "bot"), null, "its giver is gone");
	assert.equal(requestGrantOf(grantFile({}, [entry("ann"), entry("rob", "viewer", H("d")), { ...entry("bot", "agent", H("b")), requestGrant: GRANT }]), "bot"), null, "its giver looks along now");
	const anew = { ...entry("rob"), createdAt: isoAt(NOW + 1) };
	assert.equal(requestGrantOf(grantFile({}, [anew, { ...entry("bot", "agent", H("b")), requestGrant: GRANT }]), "bot"), null, "its giver's token was made anew, so it gave nothing");
	assert.deepEqual(requestGrantOf(grantFile({}, [{ ...anew, createdAt: isoAt(NOW) }, { ...entry("bot", "agent", H("b")), requestGrant: GRANT }]), "bot"), GRANT);
});

test("requestGrantEnded says when a grant is over, and it ends at that moment", () => {
	assert.equal(requestGrantEnded(GRANT, NOW), false);
	assert.equal(requestGrantEnded(GRANT, NOW + 30 * DAY - 1), false);
	assert.equal(requestGrantEnded(GRANT, NOW + 30 * DAY), true);
	assert.equal(requestGrantEnded(null, NOW), true);
	// A clock set back does not make a grant of the future count.
	assert.equal(requestGrantEnded(GRANT, NOW - 10 * 60_000), true);
	assert.equal(requestGrantEnded(GRANT, NOW - 30_000), false, "two clocks a little apart");
});

test("setRequestGrant writes a grant on one agent's entry, takes it off, and touches nothing else", () => {
	const path = join(tempDir("console-tokens-grant-"), "t.json");
	const agent = entry("bot", "agent", H("b"));
	const before = fileText([entry("rob"), { ...agent, note: "kept" }, { ...entry("eve", "viewer", H("c")), invitedBy: "rob" }], { later: 1 });
	writePrivate(path, before);
	const identity = { sha256: agent.sha256, createdAt: agent.createdAt };
	assert.deepEqual(setRequestGrant({ path, name: "bot", identity, grant: GRANT, expect: before, uid }), { ok: true });
	let read = readTokensFile({ path, uid }).file;
	assert.deepEqual(requestGrantOf(read, "bot"), GRANT);
	assert.equal(read.carry.extras.bot.note, "kept");
	assert.equal(read.carry.extras.eve.invitedBy, "rob");
	assert.equal(read.carry.top.later, 1);
	if (posix) assert.equal(fs.statSync(path).mode & 0o777, 0o600);
	const given = fs.readFileSync(path, "utf8");
	// Moved since the preview, another entry under the name, a grant no reader would take: nothing is written.
	assert.match(setRequestGrant({ path, name: "bot", identity, grant: null, expect: before, uid }).invalid, /changed after preview/);
	assert.match(setRequestGrant({ path, name: "bot", identity: { ...identity, sha256: H("f") }, grant: GRANT, uid }).invalid, /changed/);
	assert.match(setRequestGrant({ path, name: "eve", identity: { sha256: H("c"), createdAt: agent.createdAt }, grant: GRANT, uid }).invalid, /no agent token/);
	assert.match(setRequestGrant({ path, name: "bot", identity, grant: { ...GRANT, by: "ann" }, uid }).invalid, /not one this pi-dispatch reads/);
	assert.match(setRequestGrant({ path, name: "bot", identity, grant: { ...GRANT, actions: ["approve"] }, uid }).invalid, /not one this pi-dispatch reads/);
	assert.equal(fs.readFileSync(path, "utf8"), given);
	assert.deepEqual(setRequestGrant({ path, name: "bot", identity, grant: null, expect: given, uid }), { ok: true });
	read = readTokensFile({ path, uid }).file;
	assert.equal(requestGrantOf(read, "bot"), null);
	assert.deepEqual(read.carry.extras.bot, { note: "kept" });
});

test("revoking the token takes its grant along, and a new secret keeps it", () => {
	const path = join(tempDir("console-tokens-grant-"), "t.json");
	writePrivate(path, fileText([entry("rob"), { ...entry("bot", "agent", H("b")), requestGrant: GRANT }]));
	assert.ok(rotateToken({ path, name: "bot", now, random: counter(9), uid }).token);
	assert.deepEqual(requestGrantOf(readTokensFile({ path, uid }).file, "bot"), GRANT);
	assert.deepEqual(revokeToken({ path, name: "bot", uid }), { ok: true });
	assert.ok(addToken({ path, name: "bot", role: "agent", now, random: counter(20), uid }).token);
	assert.equal(requestGrantOf(readTokensFile({ path, uid }).file, "bot"), null);
});
