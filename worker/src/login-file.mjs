/**
 * Changing this host's logins in its connections file (issue #1605, `INT-AUTH-CONNECTIONS-FILE-CONTRACT`): add one, what people
 * call it, which one is a provider's default, the list of next logins, and taking one out. `editLogins` says what the file would be
 * and writes nothing; `writeLoginFile` writes it. Used by the worker for the console (host-logins.mjs) and by `pi-dispatch auth`.
 *
 * The file is a person's: what an edit does not name stays as they wrote it, the fields of a row and their order too. The edited
 * document is judged by the worker's own parser before a byte is written, and it has the lowest version that holds it: a worker
 * from before version 2 refuses such a file whole, so version 2 comes only with a field that needs it.
 */
import * as nodeFs from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { CONNECTION_NAME_MAX, CONNECTION_PLAN_MAX, NEXT_LOGINS_MAX, UNSIGNED_CONNECTION_FIELDS, connectionRowFields, connectionText, nameKey, parseAuthConnections } from "./auth-policy.mjs";
import { CREDIT_PROVIDERS, creditOf } from "./plan-credit.mjs";
import { SUBSCRIPTION_CONNECTION_LIMIT } from "./subscription-limits.mjs";

/** The reader's own bound (`readAuthPolicy`). */
const FILE_BYTES = 65_536;
const no = (refusal, more = {}) => ({ refusal, ...more });
const has = Object.hasOwn;

/**
 * The file as it is: `{ text, doc, parsed, seen }`, or `{ refusal }`. Read by the rules `readAuthPolicy` reads it by, and refused as
 * `login-file-unsafe` where this account could not put the same file back: one that root or somebody else owns.
 */
export function readLoginFile(path, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	let fd;
	try {
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW);
		const st = fs.fstatSync(fd);
		if (!st.isFile() || (st.mode & 0o022) !== 0 || (uid !== undefined && st.uid !== uid) || st.nlink > 1) return no("login-file-unsafe");
		if (st.size > FILE_BYTES) return no("login-file-invalid");
		const text = fs.readFileSync(fd, "utf8");
		return { text, doc: JSON.parse(text), parsed: parseAuthConnections(text), seen: { mode: st.mode & 0o7777, uid: st.uid, gid: st.gid, dev: st.dev, ino: st.ino } };
	} catch (error) {
		if (error?.code === "ELOOP") return no("login-file-unsafe");
		return no(error instanceof SyntaxError || String(error?.code).startsWith("auth-") ? "login-file-invalid" : "unavailable");
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
}

/** The document at the lowest version that holds it, with nothing left of a list that is empty. */
function lowest(doc) {
	const { next, ...rest } = doc;
	const lists = next && Object.keys(next).length > 0 ? { next } : {};
	const needs = has(lists, "next") || doc.connections.some((row) => UNSIGNED_CONNECTION_FIELDS.some((field) => row[field] !== undefined));
	return { ...rest, version: needs ? 2 : 1, ...lists };
}

/** `row` with `name` and `plan` as asked: a string sets one, null takes it away, undefined leaves it. A refusal where one is not text. */
function texted(row, asked, others) {
	const out = { ...row };
	for (const [field, max] of [["name", CONNECTION_NAME_MAX], ["plan", CONNECTION_PLAN_MAX]]) {
		if (asked[field] === undefined) continue;
		if (asked[field] === null) { delete out[field]; continue; }
		if (!connectionText(asked[field], max)) return no("invalid-value");
		out[field] = asked[field];
	}
	if (out.name !== undefined && others.some((other) => other.name !== undefined && nameKey(other.name) === nameKey(out.name))) return no("login-name-taken");
	return { row: out };
}

/**
 * What `edit` makes of `doc`: `{ doc }`, `{ unchanged: true }` or `{ refusal }`. One of
 * `{ op: "add", row, name, plan }`, `{ op: "edit", id, name, plan }`, `{ op: "default", id }`,
 * `{ op: "next", provider, logins, terms }` (no logins takes the list away), `{ op: "credit", id, credit }` and
 * `{ op: "extra", id, micros }` (null takes either away), and `{ op: "remove", id }`. A login that is still named in the file, as a default or on a list, is not taken out of it.
 */
export function editLogins(doc, edit) {
	const rows = doc.connections;
	const at = rows.findIndex((row) => row.id === (edit.op === "add" ? edit.row.id : edit.id));
	const row = rows[at];
	let next;
	if (edit.op === "add") {
		if (row) return no("login-exists");
		if (rows.length >= SUBSCRIPTION_CONNECTION_LIMIT) return no("login-file-full");
		const made = texted(edit.row, edit, rows);
		if (made.refusal) return made;
		next = { ...doc, connections: [...rows, made.row] };
	} else if (edit.op === "next") {
		const { [edit.provider]: _was, ...others } = doc.next ?? {};
		if (edit.logins.length > 0) {
			if (edit.terms !== true) return no("login-terms-missing");
			if (edit.logins.length < 2 || edit.logins.length > NEXT_LOGINS_MAX || new Set(edit.logins).size !== edit.logins.length) return no("invalid-value");
			if (!edit.logins.every((id) => rows.some((one) => one.id === id && one.provider === edit.provider))) return no("auth-connection-unknown");
			others[edit.provider] = { logins: [...edit.logins], acceptsNextLoginTerms: true };
		}
		next = { ...doc, next: others };
	} else {
		if (!row) return no("auth-connection-unknown");
		if (edit.op === "edit") {
			const made = texted(row, edit, rows.filter((other) => other !== row));
			if (made.refusal) return made;
			next = { ...doc, connections: rows.map((one) => (one === row ? made.row : one)) };
		} else if (edit.op === "credit") {
			const { credit: _was, ...plain } = row;
			if (edit.credit !== null) {
				if (!CREDIT_PROVIDERS.includes(row.provider)) return no("credit-provider");
				if (edit.credit.confirmsNoPaidCredits !== true) return no("credit-unconfirmed");
				if (creditOf(edit.credit) === null) return no("invalid-value");
				if (rows.some((other) => other !== row && other.credit?.key === edit.credit.key)) return no("credit-key-taken");
			}
			next = { ...doc, connections: rows.map((one) => (one === row ? { ...plain, ...(edit.credit === null ? {} : { credit: edit.credit }) } : one)) };
		} else if (edit.op === "extra") {
			const { extraUsageCreditMicros: _was, ...plain } = row;
			if (edit.micros !== null && !connectionRowFields(row.provider).includes("extraUsageCreditMicros")) return no("extra-provider");
			next = { ...doc, connections: rows.map((one) => (one === row ? (edit.micros === null ? plain : { ...row, extraUsageCreditMicros: edit.micros }) : one)) };
		} else if (edit.op === "default") next = { ...doc, bindings: { ...doc.bindings, [row.provider]: row.id } };
		else if (Object.values(doc.bindings).includes(row.id) || Object.values(doc.next ?? {}).some((list) => list.logins.includes(row.id))) return no("login-in-use");
		else next = { ...doc, connections: rows.filter((one) => one !== row) };
	}
	next = lowest(next);
	const said = ({ version: _version, ...rest }) => JSON.stringify(rest);
	if (said(next) === said(lowest(doc))) return { unchanged: true };
	try { parseAuthConnections(next); } catch { return no("login-file-invalid"); }
	return { doc: next, rewrites: doc.version === 1 && next.version === 2 };
}

/** What an edit's digest holds of the file: which file it is and every byte of it. */
export const loginFileDigest = (read) => createHash("sha256").update(JSON.stringify([read.text, read.seen])).digest("hex");

/**
 * Put `doc` in the place of the file `read` came from: a new file beside it with the same mode, whole and on disk, then one rename.
 * `plan-stale` where the file is not the one that was read any more. The caller holds the deployment's setup lock.
 */
export function writeLoginFile(path, read, doc, { fs = nodeFs, uid = process.geteuid?.(), random = randomBytes } = {}) {
	const text = `${JSON.stringify(doc, null, 2)}\n`;
	if (Buffer.byteLength(text) > FILE_BYTES) return { state: "refused", reason: "login-file-full" };
	const tmp = `${path}.${process.pid}.${random(6).toString("hex")}.tmp`;
	let fd;
	let made = false;
	try {
		fd = fs.openSync(tmp, "wx", 0o600);
		made = true;
		fs.writeFileSync(fd, text);
		// Where the file was in another group of this account, the new one is too, before it is as open as the old one was.
		if (fs.fstatSync(fd).gid !== read.seen.gid) fs.fchownSync(fd, read.seen.uid, read.seen.gid);
		fs.fchmodSync(fd, read.seen.mode);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = undefined;
		const now = readLoginFile(path, { fs, uid });
		if (now.refusal || loginFileDigest(now) !== loginFileDigest(read)) return { state: "refused", reason: "plan-stale" };
		fs.renameSync(tmp, path);
		made = false;
		// The rename is on disk only once its folder is. A folder that cannot be opened for it leaves the file whole either way.
		try { const dir = fs.openSync(dirname(path), "r"); try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); } } catch { /* whole either way */ }
		return { state: "applied", reason: "ready" };
	} catch {
		return { state: "refused", reason: "login-file-unsafe" };
	} finally {
		if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
		if (made) try { fs.unlinkSync(tmp); } catch { /* never made */ }
	}
}
