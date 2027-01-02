/**
 * The operator console's tokens file (issue #640, INT-CONSOLE-TOKENS-FILE-CONTRACT).
 *
 * One JSON file, `{version: 1, generation, tokens: [{name, role, sha256, createdAt}]}`, at PI_CONSOLE_TOKENS_FILE
 * (default `console-tokens.json` in the deployment directory). The console reads it to sign a browser in; its writers
 * are the CLI (`pi-dispatch-console token ...`), `pi-dispatch console bootstrap` (`console-bootstrap.mjs`, the first
 * operator) and the console's setup page (`admin/src/setup-actions.mjs`, a viewer and its undo), all through the
 * writers below, and doctor judges it. Only the SHA-256 of each token is kept, so a copy of the file signs nobody in.
 *
 * ACROSS VERSIONS (issue #761). Within version 1 a later release may add only what an older reader can safely ignore:
 * a role (an entry whose role this build does not know signs nobody in here, which is narrower) and a field or a
 * top-level key (carried and ignored). Such an entry is KEPT, never dropped: `parseTokensFile` puts it in `carry.kept`,
 * apart from `tokens`, so every reader of `tokens` (the sign-in, the login code, the operator count, the setup grants,
 * doctor) never meets it, and every writer writes it back. A field of an entry or a key of the file that would NARROW
 * who may sign in (an expiry, a scope, another hash, a file-wide minimum role) raises `version`, which every older
 * reader refuses as a whole file: carried and ignored, it would widen access on an older console.
 *
 * WHY SHA-256 AND NOT A PASSWORD KDF (bcrypt, scrypt, argon2): a KDF exists to make guessing a LOW-entropy secret slow.
 * These tokens are 32 random bytes (256 bits) from the CSPRNG, which no amount of guessing reaches, so a slow hash adds
 * only CPU per login and a dependency. A fast hash of a full-entropy secret is the standard construction for API
 * tokens. Do not "fix" this to a KDF; a token an operator typed would be the case for one, and none is.
 *
 * WHY THE FILE IS JUDGED LIKE ssh JUDGES authorized_keys: whoever can write it can add an operator, and whoever can read
 * it learns who exists. So a symlink, anything but a regular file, any group or world bit, or another owner than the
 * process is a refusal, never a warning. The read opens with O_NOFOLLOW and re-checks the open descriptor, so a link
 * swapped in between the lstat and the read is refused too.
 *
 * Writes are tmp + rename in the same directory (a tmp of its own, created exclusively at 0600), a symlinked target is
 * refused, and the file is re-read right before the rename: a concurrent writer's change is a refusal, never a silent
 * lost update.
 */
import * as nodeFs from "node:fs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { isProjectId } from "./project-id.mjs";

/** Every plaintext token starts with this, so a leaked one is greppable and a secret scanner can match it. */
export const TOKEN_PREFIX = "pdc_";

/** A token's name: lowercase, starts with a letter or digit, at most 32 characters. It lands in audit rows and logs. */
export const TOKEN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/** The roles a token can carry: an operator may write, a viewer only reads. */
export const TOKEN_ROLES = Object.freeze(["operator", "viewer", "agent"]);

/**
 * The shape of a role (issue #761): every role above has it, and a role a later release adds must keep it. An entry
 * whose role this build does not know but has this shape is kept and signs in nowhere here; any other role is a file
 * this build cannot read, refused as before.
 */
export const TOKEN_ROLE_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** An entry's four fields, the only ones `tokens` holds; the rest of a known entry is carried (`carry.extras`). */
const ENTRY_FIELDS = Object.freeze(["name", "role", "sha256", "createdAt"]);
/** The top-level keys this build reads; any other is carried (`carry.top`). */
const FILE_KEYS = Object.freeze(["version", "generation", "tokens"]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const DEFAULT_FILE = "console-tokens.json";
const ADD_HINT = "`pi-dispatch-console token add --name <name> --role operator`";

/** A new plaintext token: the prefix plus 32 random bytes as base64url (43 characters). Shown once, never stored. */
export function newToken(random = randomBytes) {
	return `${TOKEN_PREFIX}${random(32).toString("base64url")}`;
}

/** The SHA-256 of a token, lowercase hex: what the file keeps. */
export function hashToken(token) {
	return createHash("sha256").update(String(token), "utf8").digest("hex");
}

/** The tokens file's absolute path: PI_CONSOLE_TOKENS_FILE, or `console-tokens.json`, resolved against `dir`. */
export function tokensFilePath(env, dir) {
	const configured = typeof env?.PI_CONSOLE_TOKENS_FILE === "string" ? env.PI_CONSOLE_TOKENS_FILE.trim() : "";
	return resolve(dir, configured || DEFAULT_FILE);
}

/** `key` set on `target` as an own data property, whatever its name (`__proto__` included): a carried key from a file. */
function defineOwn(target, key, value) {
	Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
	return target;
}

/**
 * Parse and validate the file's text. Returns `{version: 1, generation, tokens}` with each entry of a known role reduced
 * to its four fields, or THROWS an Error whose message is a sentence an operator can act on. A version other than 1 is
 * refused (a newer pi-dispatch wrote it, and reading it as 1 could drop a rule it added). Duplicate names are refused (a
 * revoke would remove only one), and so are duplicate hashes (two names for one secret make the audit row's actor
 * ambiguous), across the known and the kept entries alike. The message never quotes a hash.
 *
 * What a later release wrote that this one does not read (issue #761, the header) is in `carry`, present only when it
 * holds something, so a file with nothing to carry parses to exactly the shape it always did: `carry.kept`, each entry
 * whose role has `TOKEN_ROLE_RE`'s shape but is not in `TOKEN_ROLES`, as it was written (its name, sha256 and createdAt
 * are judged as a known entry's are); `carry.extras`, a known entry's fields beyond its four, by the entry's name; and
 * `carry.top`, the top-level keys beyond `version`, `generation` and `tokens`. `serialize` writes all three back.
 */
export function parseTokensFile(text, path) {
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new Error(`the console tokens file ${path} is not valid JSON; fix it by hand or remove it and run ${ADD_HINT}`);
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
		throw new Error(`the console tokens file ${path} must hold a JSON object with "version" and "tokens"`);
	}
	if (raw.version !== 1) {
		const seen = raw.version === undefined ? "no version" : `version ${JSON.stringify(raw.version)}`;
		throw new Error(`the console tokens file ${path} has ${seen}, and this pi-dispatch reads only version 1; it was written by another pi-dispatch, so upgrade this one or recreate the file with ${ADD_HINT}`);
	}
	const generation = raw.generation === undefined ? 0 : raw.generation;
	if (!Number.isSafeInteger(generation) || generation < 0) {
		throw new Error(`the console tokens file ${path} has a "generation" that is not a whole number of 0 or more; set it to 0`);
	}
	if (!Array.isArray(raw.tokens)) {
		throw new Error(`the console tokens file ${path} has no "tokens" list; add one with ${ADD_HINT}`);
	}
	const names = new Set();
	const hashes = new Set();
	const tokens = [];
	const kept = [];
	const extras = {};
	raw.tokens.forEach((entry, i) => {
		const at = `entry ${i + 1} of the console tokens file ${path}`;
		if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} is not an object`);
		if (typeof entry.name !== "string" || !TOKEN_NAME_RE.test(entry.name)) {
			throw new Error(`${at} has a name that is not 1 to 32 characters of a-z, 0-9, '.', '_' and '-' starting with a letter or digit`);
		}
		if (names.has(entry.name)) throw new Error(`${at} repeats the name "${entry.name}"; remove one of them (token revoke removes both)`);
		names.add(entry.name);
		const known = TOKEN_ROLES.includes(entry.role);
		if (!known && !(typeof entry.role === "string" && TOKEN_ROLE_RE.test(entry.role))) {
			throw new Error(`${at} ("${entry.name}") has a role other than ${TOKEN_ROLES.join(" or ")}, and not the shape of one a later pi-dispatch adds (a-z, 0-9 and '-', starting with a letter, at most 32)`);
		}
		if (typeof entry.sha256 !== "string" || !SHA256_HEX_RE.test(entry.sha256)) {
			throw new Error(`${at} ("${entry.name}") has a sha256 that is not 64 lowercase hex characters; rotate it with \`pi-dispatch-console token rotate --name ${entry.name}\``);
		}
		if (hashes.has(entry.sha256)) throw new Error(`${at} ("${entry.name}") has the same secret as another entry; rotate one of them`);
		hashes.add(entry.sha256);
		if (typeof entry.createdAt !== "string" || Number.isNaN(Date.parse(entry.createdAt))) {
			throw new Error(`${at} ("${entry.name}") has a createdAt that is not an ISO date`);
		}
		if (!known) {
			// As written, never rebuilt: the release that added its role reads every field of it.
			kept.push(entry);
			return;
		}
		tokens.push({ name: entry.name, role: entry.role, sha256: entry.sha256, createdAt: entry.createdAt });
		const more = Object.keys(entry).filter((k) => !ENTRY_FIELDS.includes(k));
		if (more.length > 0) defineOwn(extras, entry.name, more.reduce((out, k) => defineOwn(out, k, entry[k]), {}));
	});
	const top = Object.keys(raw).filter((k) => !FILE_KEYS.includes(k)).reduce((out, k) => defineOwn(out, k, raw[k]), {});
	const carried = kept.length > 0 || Object.keys(extras).length > 0 || Object.keys(top).length > 0;
	return carried ? { version: 1, generation, tokens, carry: { kept, extras, top } } : { version: 1, generation, tokens };
}

/** Who invited the person named `name` (issue #1734), or null where the file does not say. */
export function invitedByOf(file, name) {
	const by = Object.hasOwn(file?.carry?.extras ?? {}, name) ? file.carry.extras[name].invitedBy : null;
	return typeof by === "string" && TOKEN_NAME_RE.test(by) ? by : null;
}

/**
 * What a grant may let an agent token do for the person, beside reading their requests (issue #1736), and `propose`: put new goals before them (issue #1912).
 * A console from before an act reads a grant that names it as none, so nothing it does not know is ever let.
 */
export const REQUEST_GRANT_ACTIONS = Object.freeze(["withdraw", "answer", "report", "tick", "propose"]);
/** Those of them that may start a run, or say something to one: they take the two limits a day. */
export const REQUEST_GRANT_SENDS = Object.freeze(["answer", "report"]);
/** The longest a grant lasts, in days, and the most projects and answers a day it holds. */
export const REQUEST_GRANT_DAYS_MAX = 90;
export const REQUEST_GRANT_PROJECTS_MAX = 50;
export const REQUEST_GRANT_ANSWERS_MAX = 200;
export const REQUEST_GRANT_USD_MAX = 10_000;
const DAY_MS = 86_400_000;
/** How far a grant's start may lie ahead of this clock: two machines' clocks, never a grant for later. */
const GRANT_CLOCK_MS = 60_000;
const GRANT_KEYS = Object.freeze(["projects", "actions", "answersADay", "usdADay", "ownerDecisions", "until", "by", "at"]);
const isoMs = (text) => (typeof text === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text) ? Date.parse(text) : Number.NaN);

/** `raw` as a grant, or null where it is not exactly one this release writes. */
function parsedGrant(raw) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
	const keys = Object.keys(raw);
	if (keys.length !== GRANT_KEYS.length || !GRANT_KEYS.every((k) => Object.hasOwn(raw, k))) return null;
	const { projects, actions, answersADay, usdADay, ownerDecisions, until, by, at } = raw;
	const once = (list) => new Set(list).size === list.length;
	if (!Array.isArray(projects) || projects.length === 0 || projects.length > REQUEST_GRANT_PROJECTS_MAX || !once(projects)) return null;
	if (!projects.every((id) => isProjectId(id))) return null;
	if (!Array.isArray(actions) || !once(actions) || !actions.every((a) => REQUEST_GRANT_ACTIONS.includes(a))) return null;
	const answers = Number.isSafeInteger(answersADay) && answersADay >= 1 && answersADay <= REQUEST_GRANT_ANSWERS_MAX;
	const usd = typeof usdADay === "number" && Number.isFinite(usdADay) && usdADay >= 0 && usdADay <= REQUEST_GRANT_USD_MAX;
	if (actions.some((a) => REQUEST_GRANT_SENDS.includes(a)) ? !(answers && usd) : !((answers || answersADay === null) && (usd || usdADay === null))) return null;
	if (typeof ownerDecisions !== "boolean" || typeof by !== "string" || !TOKEN_NAME_RE.test(by)) return null;
	const from = isoMs(at), to = isoMs(until);
	if (!(to > from) || to - from > REQUEST_GRANT_DAYS_MAX * DAY_MS) return null;
	return { projects: [...projects], actions: [...actions], answersADay, usdADay, ownerDecisions, until, by, at };
}

/**
 * The grant the agent token `name` holds to handle requests for a person (issue #1736), or null. A field of the entry that an older
 * reader carries and ignores, which is narrower: there the token can do none of it. Read strictly, since the reverse would widen: a
 * grant with a field, a project or an action this release does not know is no grant, and so is one whose giver no longer is an operator.
 */
export function requestGrantOf(file, name) {
	const entry = (Array.isArray(file?.tokens) ? file.tokens : []).find((t) => t.name === name);
	if (entry?.role !== "agent" || !Object.hasOwn(file.carry?.extras ?? {}, name)) return null;
	const grant = parsedGrant(file.carry.extras[name].requestGrant);
	// The giver's own token, not only the name: one made anew under it, by `rotate` or after a revoke, gave nothing yet.
	return grant !== null && file.tokens.some((t) => t.name === grant.by && t.role === "operator" && Date.parse(t.createdAt) <= Date.parse(grant.at)) ? grant : null;
}

/** Whether `grant` is over at `at` (or never began): from its end on, nothing goes through it. */
export function requestGrantEnded(grant, at) {
	return grant === null || !(at < Date.parse(grant.until)) || Date.parse(grant.at) > at + GRANT_CLOCK_MS;
}

/**
 * The entries `parseTokensFile` kept for a role this build does not know (issue #761), as written: none when the file
 * carries nothing. They sign in nowhere, count as no operator and match no setup grant, because no reader of `tokens`
 * sees them; `token list` and doctor name them.
 */
export function keptTokens(file) {
	return Array.isArray(file?.carry?.kept) ? file.carry.kept : [];
}

/**
 * Every name the file holds, known and kept (issue #761): a new entry must not take a name a kept entry holds, or the
 * file would hold the name twice and the release that knows its role would refuse it. Not a list of names that may sign
 * in: that is `tokens` alone.
 */
export function tokenNames(file) {
	return [...(Array.isArray(file?.tokens) ? file.tokens : []), ...keptTokens(file)].map((t) => t.name);
}

/** The uid the file must belong to by default: this process's, or undefined where there is none (Windows). */
function processUid() {
	return typeof process.getuid === "function" ? process.getuid() : undefined;
}

/** What is wrong with a stat of the tokens file, or null. Shared by the lstat and the open-descriptor check. */
function statProblem(st, path, uid) {
	if (st.isSymbolicLink?.()) {
		return `the console tokens file ${path} is a symbolic link, and the console reads only a regular file; point PI_CONSOLE_TOKENS_FILE at the real file`;
	}
	if (!st.isFile()) return `the console tokens file ${path} is not a regular file; remove it and run ${ADD_HINT}`;
	if ((st.mode & 0o077) !== 0) {
		return `the console tokens file ${path} can be read or written by other accounts (mode ${(st.mode & 0o777).toString(8).padStart(3, "0")}); run \`chmod 600 ${path}\``;
	}
	if (uid !== undefined && uid !== null && st.uid !== uid) {
		return `the console tokens file ${path} is owned by uid ${st.uid}, not by this account (uid ${uid}); run the console as that account, or \`chown\` the file to this one`;
	}
	return null;
}

/**
 * null when the file at `path` is fit to read, else the sentence saying why not: missing, a symlink (by lstat, never
 * stat), not a regular file, any group or world mode bit, or an owner other than `uid`. `uid` defaults to this
 * process's; null skips the owner check (Windows has no uid).
 */
export function tokensFileProblem({ path, fs = nodeFs, uid = processUid() }) {
	let st;
	try {
		st = fs.lstatSync(path);
	} catch (e) {
		if (e?.code === "ENOENT") return `the console tokens file ${path} does not exist; create the first operator with ${ADD_HINT}`;
		return `the console tokens file ${path} could not be inspected (${typeof e?.code === "string" ? e.code : "error"}); check its directory's permissions`;
	}
	return statProblem(st, path, uid);
}

/**
 * Read the tokens file: `{file}` (the parsed shape) or `{refusal}` (a sentence). The problem check first, then the
 * read through an O_NOFOLLOW descriptor whose own fstat is judged again, so the bytes parsed are the file judged.
 */
export function readTokensFile({ path, fs = nodeFs, uid = processUid() }) {
	const read = readTokensText(path, fs, uid);
	return read.refusal ? { refusal: read.refusal } : { file: read.file };
}

/** The validated descriptor's bytes and shape for a confirmed caller; neither may be rendered (#774). */
export function readTokensSnapshot({ path, fs = nodeFs, uid = processUid() }) {
	return readTokensText(path, fs, uid);
}

/** `readTokensFile`, plus the exact `text` that was judged and parsed (a writer's `before`). */
function readTokensText(path, fs, uid) {
	const problem = tokensFileProblem({ path, fs, uid });
	if (problem) return { refusal: problem };
	let text;
	try {
		text = readJudged(path, fs, uid);
	} catch (e) {
		if (e?.refusal) return { refusal: e.refusal };
		return { refusal: `the console tokens file ${path} could not be read (${typeof e?.code === "string" ? e.code : "error"}); check its permissions` };
	}
	try {
		return { file: parseTokensFile(text, path), text };
	} catch (e) {
		return { refusal: e?.message ?? String(e) };
	}
}

/** The file's text read through a no-follow descriptor whose fstat passes `statProblem`; throws `{refusal}` if not. */
function readJudged(path, fs, uid) {
	const noFollow = fs.constants?.O_NOFOLLOW ?? nodeFs.constants.O_NOFOLLOW ?? 0;
	const rdOnly = fs.constants?.O_RDONLY ?? nodeFs.constants.O_RDONLY;
	if (typeof fs.openSync !== "function" || typeof fs.fstatSync !== "function") return fs.readFileSync(path, "utf8");
	let fd;
	try {
		fd = fs.openSync(path, rdOnly | noFollow);
	} catch (e) {
		if (e?.code === "ELOOP") throw { refusal: statProblem({ isSymbolicLink: () => true }, path, uid) };
		throw e;
	}
	try {
		const problem = statProblem(fs.fstatSync(fd), path, uid);
		if (problem) throw { refusal: problem };
		return fs.readFileSync(fd, "utf8");
	} finally {
		fs.closeSync(fd);
	}
}

/**
 * The entry whose token `presented` is, or null. The presented value is hashed and compared against EVERY entry with
 * `timingSafeEqual`, without an early exit, so the time taken says nothing about which entry (or how much of one)
 * matched. Equal-length buffers always: both sides are 32-byte digests.
 */
export function findToken(file, presented) {
	if (typeof presented !== "string" || presented === "" || !Array.isArray(file?.tokens)) return null;
	const digest = createHash("sha256").update(presented, "utf8").digest();
	let found = null;
	for (const entry of file.tokens) {
		const stored = Buffer.from(typeof entry?.sha256 === "string" && SHA256_HEX_RE.test(entry.sha256) ? entry.sha256 : "0".repeat(64), "hex");
		if (timingSafeEqual(stored, digest) && found === null) found = entry;
	}
	return found;
}

/**
 * The worker-written entry (`WORKER_TOKEN_ROLES`, issue #1191) whose secret `presented` is, or null: the fleet chat's
 * token, found among the kept entries, where `findToken` never looks. A console signs it in under its own role alone
 * (`fleet-chat`), which reaches only the fleet chat's routes. Constant time over every kept entry, as `findToken` is.
 */
export function findWorkerToken(file, presented) {
	if (typeof presented !== "string" || presented === "") return null;
	const digest = createHash("sha256").update(presented, "utf8").digest();
	let found = null;
	for (const entry of keptTokens(file)) {
		const stored = Buffer.from(typeof entry?.sha256 === "string" && SHA256_HEX_RE.test(entry.sha256) ? entry.sha256 : "0".repeat(64), "hex");
		if (timingSafeEqual(stored, digest) && found === null && WORKER_TOKEN_ROLES.includes(entry.role)) found = { name: entry.name, role: entry.role, sha256: entry.sha256, createdAt: entry.createdAt };
	}
	return found;
}

/** How many operator tokens the file holds. The console refuses to start on none. */
export function operatorCount(file) {
	return Array.isArray(file?.tokens) ? file.tokens.filter((t) => t?.role === "operator").length : 0;
}

/**
 * The serialized file, the one shape every writer produces: the known entries (each with its carried fields after its
 * four), then the kept ones as they were read, then the carried top-level keys (issue #761). A file that carries nothing
 * is written byte for byte as before; a kept entry moves after the known ones, which means nothing to any reader.
 */
function serialize(file) {
	const extras = file.carry?.extras ?? {};
	const tokens = file.tokens.map((t) => (Object.hasOwn(extras, t.name) ? { ...t, ...extras[t.name] } : t));
	return `${JSON.stringify({ version: 1, generation: file.generation, tokens: [...tokens, ...keptTokens(file)], ...(file.carry?.top ?? {}) }, null, 2)}\n`;
}

/**
 * The file as it is now, for a writer: `{file, text}` (text null when it does not exist yet, then `file` is the empty
 * one) or `{invalid}`. An existing file must pass the same check the console applies, so the CLI never quietly keeps
 * writing a file the console would refuse.
 */
function loadForWrite(path, fs, uid, { create }) {
	let missing = false;
	try {
		fs.lstatSync(path);
	} catch (e) {
		if (e?.code !== "ENOENT") return { invalid: `the console tokens file ${path} could not be inspected (${typeof e?.code === "string" ? e.code : "error"}); nothing was written` };
		missing = true;
	}
	if (missing) {
		if (!create) return { invalid: `the console tokens file ${path} does not exist, so there is nothing to change; create the first operator with ${ADD_HINT}` };
		return { file: { version: 1, generation: 0, tokens: [] }, text: null };
	}
	// ONE read: the text parsed is the text the pre-rename re-check compares against. A second read for `before` could
	// see another command's write that `next` (built from the first) does not hold, pass the re-check, and lose it.
	const read = readTokensText(path, fs, uid);
	if (read.refusal) return { invalid: `${read.refusal}. Nothing was written` };
	return { file: read.file, text: read.text };
}

/** The file's text, null when missing; any other read error is its own string, which no file's text equals. */
function snapshot(fs, path) {
	try {
		return fs.readFileSync(path, "utf8");
	} catch (e) {
		return e?.code === "ENOENT" ? null : `\u0000unreadable:${typeof e?.code === "string" ? e.code : "error"}`;
	}
}

/**
 * Replace the file with `next`: a tmp of its own beside it (`wx`, 0600, chmod'd exactly since create is masked by the
 * umask), the target re-checked as not a symlink and as still holding `before` right before the rename, then rename.
 * Returns `{ok}` or `{invalid}`.
 */
function writeTokens(path, next, before, fs, random) {
	const code = (e) => (typeof e?.code === "string" ? e.code : "error");
	const linked = () => {
		try {
			return fs.lstatSync(path).isSymbolicLink();
		} catch {
			return false;
		}
	};
	if (linked()) return { invalid: `the console tokens file ${path} is a symbolic link, and the console writes only a regular file; point PI_CONSOLE_TOKENS_FILE at the real file. Nothing was written` };
	const tmp = `${path}.${process.pid}.${random(6).toString("hex")}.tmp`;
	const drop = () => {
		try {
			fs.unlinkSync(tmp);
		} catch {
			// nothing to drop
		}
	};
	try {
		fs.writeFileSync(tmp, serialize(next), { mode: 0o600, flag: "wx" });
	} catch (e) {
		return { invalid: `the console tokens file ${path} could not be written (${code(e)}: a new file beside it could not be created; does its directory exist and belong to this account?). Nothing was written` };
	}
	try {
		fs.chmodSync(tmp, 0o600);
	} catch (e) {
		drop();
		return { invalid: `the console tokens file ${path} could not be written (${code(e)}: the new file could not be made private). Nothing was written` };
	}
	if (linked() || snapshot(fs, path) !== before) {
		drop();
		return { invalid: `the console tokens file ${path} changed while this change was being made (another command wrote it); nothing was written. Run the command again` };
	}
	try {
		fs.renameSync(tmp, path);
	} catch (e) {
		drop();
		return { invalid: `the console tokens file ${path} could not be replaced (${code(e)}); nothing was written` };
	}
	return { ok: true };
}

/** The ISO time of `now()`. */
function iso(now) {
	return new Date(now()).toISOString();
}

/**
 * Add a token named `name` with `role`: `{token, entry}` (the plaintext, to print ONCE, and the stored entry) or
 * `{invalid}`. Creates the file at 0600 when it is missing. An existing name is refused: rotate it instead, so a typo
 * never silently replaces someone's secret. So is a name an entry kept for a role this build does not know holds (issue
 * #761): the file would then hold the name twice, which the release that knows that role refuses.
 */
export function addToken({ path, name, role, fs = nodeFs, now = () => Date.now(), random = randomBytes, uid = processUid(), expect = undefined, invitedBy = undefined }) {
	if (typeof name !== "string" || !TOKEN_NAME_RE.test(name)) {
		return { invalid: "a token name is 1 to 32 characters of a-z, 0-9, '.', '_' and '-', starting with a letter or digit" };
	}
	if (!TOKEN_ROLES.includes(role)) return { invalid: `a token's role is ${TOKEN_ROLES.join(" or ")}` };
	const loaded = loadForWrite(path, fs, uid, { create: true });
	if (loaded.invalid) return loaded;
	if (expect !== undefined && loaded.text !== expect) return { invalid: "the console tokens file changed after preview; nothing was written" };
	if (loaded.file.tokens.some((t) => t.name === name)) {
		return { invalid: `a token named "${name}" already exists; give it a new secret with \`pi-dispatch-console token rotate --name ${name}\`, or choose another name` };
	}
	const keptEntry = keptTokens(loaded.file).find((t) => t.name === name);
	if (keptEntry) return { invalid: `a token named "${name}" already exists, with the role \`${keptEntry.role}\` that this pi-dispatch-console does not know; choose another name` };
	const token = newToken(random);
	const entry = { name, role, sha256: hashToken(token), createdAt: iso(now) };
	// Issue #1734: who invited this person, for their own pages to say. A carried field, which an older reader keeps and ignores.
	const by = typeof invitedBy === "string" && TOKEN_NAME_RE.test(invitedBy) ? { invitedBy } : {};
	const written = writeTokens(path, { ...loaded.file, tokens: [...loaded.file.tokens, { ...entry, ...by }] }, loaded.text, fs, random);
	if (written.invalid) return written;
	return { token, entry };
}

/**
 * The roles only a worker writes (issue #1191): `fleet-chat`, the token its worker makes for the fleet chat resident at
 * each start and withdraws before each stop. NOT in `TOKEN_ROLES`, on purpose: a console that has not learnt the role
 * (its own handling lands with the console's chat API) keeps the entry and signs nobody in with it (issue #761's rule),
 * which is narrower; a console that has, signs it in under that role alone, never as a person.
 */
export const WORKER_TOKEN_ROLES = Object.freeze(["fleet-chat"]);
/**
 * Make, or make anew, the worker-written token `name` of `role` (`WORKER_TOKEN_ROLES`): `{ token, entry }`, the
 * plaintext for the worker's own use, or `{ invalid }`. An entry already under the name with the same role is replaced
 * (its secret, and every session signed in with it, end); a person's token under the name is never touched, and the
 * mint is refused instead. Written as a kept entry, as the file's reader takes a role it does not know.
 */
export function mintWorkerToken({ path, name, role, create = true, fs = nodeFs, now = () => Date.now(), random = randomBytes, uid = processUid() }) {
	if (typeof name !== "string" || !TOKEN_NAME_RE.test(name)) return { invalid: "a token name is 1 to 32 characters of a-z, 0-9, '.', '_' and '-', starting with a letter or digit" };
	if (!WORKER_TOKEN_ROLES.includes(role)) return { invalid: `a worker writes only tokens of the role ${WORKER_TOKEN_ROLES.join(" or ")}` };
	const loaded = loadForWrite(path, fs, uid, { create });
	if (loaded.invalid) return loaded;
	if (loaded.file.tokens.some((t) => t.name === name)) return { invalid: `a person's token is named "${name}", so the ${role} token was not made: revoke or rename that token` };
	const kept = keptTokens(loaded.file);
	const other = kept.find((t) => t.name === name && t.role !== role);
	if (other) return { invalid: `a token named "${name}" with the role \`${other.role}\` exists, so the ${role} token was not made` };
	const token = newToken(random);
	const entry = { name, role, sha256: hashToken(token), createdAt: iso(now) };
	const carry = loaded.file.carry ?? { kept: [], extras: {}, top: {} };
	const next = { ...loaded.file, carry: { ...carry, kept: [...kept.filter((t) => t.name !== name), entry] } };
	const written = writeTokens(path, next, loaded.text, fs, random);
	if (written.invalid) return written;
	return { token, entry };
}
/**
 * Withdraw the worker-written token `name` of `role`: `{ ok, removed }`, `removed` false where none was there, or
 * `{ invalid }`. A person's token under the name is never removed.
 */
export function withdrawWorkerToken({ path, name, role, sha256 = null, fs = nodeFs, random = randomBytes, uid = processUid() }) {
	if (!WORKER_TOKEN_ROLES.includes(role)) return { invalid: `a worker withdraws only tokens of the role ${WORKER_TOKEN_ROLES.join(" or ")}` };
	// A missing file holds no token: loaded as empty, nothing written.
	const loaded = loadForWrite(path, fs, uid, { create: true });
	if (loaded.invalid) return loaded;
	const kept = keptTokens(loaded.file);
	// With `sha256`, only the entry holding that secret: one a later mint replaced (another start of the fleet chat) stays.
	const mine = (t) => t.name === name && t.role === role && (sha256 === null || t.sha256 === sha256);
	if (!kept.some(mine)) return { ok: true, removed: false };
	const carry = loaded.file.carry;
	const written = writeTokens(path, { ...loaded.file, carry: { ...carry, kept: kept.filter((t) => !mine(t)) } }, loaded.text, fs, random);
	return written.invalid ? written : { ok: true, removed: true };
}
/**
 * Remove the token named `name`, a kept one (issue #761) included: `{ok}` or `{invalid}`. Every session signed in with it
 * ends on its next request.
 */
export function revokeToken({ path, name, fs = nodeFs, random = randomBytes, uid = processUid(), expect = undefined, identity = undefined }) {
	const loaded = loadForWrite(path, fs, uid, { create: false });
	if (loaded.invalid) return loaded;
	if (expect !== undefined && loaded.text !== expect) return { invalid: "the console tokens file changed after preview; nothing was written" };
	const entry = loaded.file.tokens.find((t) => t.name === name);
	// `identity` (the setup page's undo of the viewer it made) names a known entry only, so a kept one never matches it.
	if (identity !== undefined && (!entry || entry.sha256 !== identity.sha256 || entry.createdAt !== identity.createdAt || entry.role !== identity.role)) return { invalid: "the viewer entry changed; the replacement was not revoked" };
	const kept = keptTokens(loaded.file);
	// A kept entry (issue #761) can be removed here: taking access away is safe whatever the role means.
	if (!entry && !kept.some((t) => t.name === name)) return { invalid: `there is no token named "${String(name)}"; \`pi-dispatch-console token list\` shows the names` };
	const carry = loaded.file.carry;
	const next = { ...loaded.file, tokens: loaded.file.tokens.filter((t) => t.name !== name) };
	// Its carried fields go with it, so a token added later under the same name does not inherit them.
	if (carry) next.carry = { ...carry, kept: kept.filter((t) => t.name !== name), extras: Object.keys(carry.extras).filter((k) => k !== name).reduce((out, k) => defineOwn(out, k, carry.extras[k]), {}) };
	return writeTokens(path, next, loaded.text, fs, random);
}

/**
 * Give the token named `name` a new secret, keeping its role and its carried fields (issue #761): `{token, entry}` or
 * `{invalid}`. The old secret stops working, and every session signed in with it ends on its next request (its hash is
 * gone from the file). An entry kept for a role this build does not know is refused.
 */
export function rotateToken({ path, name, fs = nodeFs, now = () => Date.now(), random = randomBytes, uid = processUid() }) {
	const loaded = loadForWrite(path, fs, uid, { create: false });
	if (loaded.invalid) return loaded;
	const old = loaded.file.tokens.find((t) => t.name === name);
	const keptEntry = old ? null : keptTokens(loaded.file).find((t) => t.name === name);
	// A kept entry (issue #761) keeps the secret it has: a new one written by this build could lose a field of the entry
	// the release that knows its role relies on, and a rotate that cannot say what the token can do is not one to make.
	if (keptEntry) return { invalid: `the token "${keptEntry.name}" cannot be rotated here: its role \`${keptEntry.role}\` is not one this pi-dispatch-console knows; rotate it with the release that added that role, or revoke it` };
	if (!old) return { invalid: `there is no token named "${String(name)}"; \`pi-dispatch-console token list\` shows the names` };
	const token = newToken(random);
	const entry = { name, role: old.role, sha256: hashToken(token), createdAt: iso(now) };
	const written = writeTokens(path, { ...loaded.file, tokens: loaded.file.tokens.map((t) => (t.name === name ? entry : t)) }, loaded.text, fs, random);
	if (written.invalid) return written;
	return { token, entry };
}

/**
 * Give the agent token `name` the grant `grant` (issue #1736), or take it off (`null`): `{ok}` or `{invalid}`. `identity` is the entry the
 * preview showed, so a token made anew under the name gets nothing, and `expect` the file's text then. A grant `requestGrantOf` would not
 * read back is never written.
 */
export function setRequestGrant({ path, name, identity, grant, expect = undefined, fs = nodeFs, random = randomBytes, uid = processUid() }) {
	const loaded = loadForWrite(path, fs, uid, { create: false });
	if (loaded.invalid) return loaded;
	if (expect !== undefined && loaded.text !== expect) return { invalid: "the console tokens file changed after preview; nothing was written" };
	const entry = loaded.file.tokens.find((t) => t.name === name);
	if (entry?.role !== "agent") return { invalid: `there is no agent token named "${String(name)}"; nothing was written` };
	// Taking one off is right for whatever token has the name now.
	if (grant !== null && (entry.sha256 !== identity?.sha256 || entry.createdAt !== identity?.createdAt)) return { invalid: `the token named "${name}" changed after preview; nothing was written` };
	const carry = loaded.file.carry ?? { kept: [], extras: {}, top: {} };
	const own = Object.keys(carry.extras[name] ?? {}).filter((k) => k !== "requestGrant").reduce((out, k) => defineOwn(out, k, carry.extras[name][k]), {});
	if (grant !== null) own.requestGrant = grant;
	const extras = Object.keys(carry.extras).filter((k) => k !== name).reduce((out, k) => defineOwn(out, k, carry.extras[k]), {});
	if (Object.keys(own).length > 0) defineOwn(extras, name, own);
	const next = { ...loaded.file, carry: { ...carry, extras } };
	if (grant !== null && requestGrantOf(next, name) === null) return { invalid: "this grant is not one this pi-dispatch reads; nothing was written" };
	return writeTokens(path, next, loaded.text, fs, random);
}

/**
 * End every console session at once: bump `generation`, which every session was created under, so each one fails its
 * next request. The tokens stay valid. `{ok, generation}` (the new one) or `{invalid}`.
 */
export function endAllSessions({ path, fs = nodeFs, random = randomBytes, uid = processUid() }) {
	const loaded = loadForWrite(path, fs, uid, { create: false });
	if (loaded.invalid) return loaded;
	const generation = loaded.file.generation + 1;
	const written = writeTokens(path, { ...loaded.file, generation }, loaded.text, fs, random);
	if (written.invalid) return written;
	return { ok: true, generation };
}
