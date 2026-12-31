/**
 * A resident's messages as its worker carries them (issue #1266, `DES-RESIDENT-MESSAGES-VIA-THE-WORKER`,
 * `INT-RESIDENT-MESSAGES-KEY`, `INT-STEER-INBOX-CONTRACT` "A resident's messages"): the delivery into its read-only
 * `/inbox/messages`, as the recipient's lease holder, and the outbox it sends and answers through, `/pages/outbox.json`,
 * as the sender's. Every write is the message store's (resident-messages.mjs), behind the resident's own lease, so a
 * holder that lost its lease changes nothing; the supervisor asks this module only while it holds the lease.
 *
 * THE DELIVERY (`deliver`), on every tick while the container runs and forced right before each start, the place the
 * answers to its questions are delivered (resident-questions.mjs), with the same lessons. The records are read only
 * where the thread's counter moved since this process's last full pass, what the pass judged by changed (the entry's
 * `messages`, or which residents it shares a pair with, each way), that pass is `RESIDENT_MESSAGES_FULL_PASS_MS` old, or
 * `force`; else nothing is read but the counter. Each message to it still `queued`, oldest first, is judged again
 * against this worker's triggers file now (`residentMessageWayDeclared`): a person's needs `messages.people`, a
 * resident's the pair from its sender named by both entries, and a resident's answer its original's pair, from this
 * resident to the one answering. One that is not declared is refused `not-declared` by the store, never delivered, and
 * audited. One that is: its file first, `<seq:06d>-<id>.json` in `<residentsDir>/<name>/inbox/messages`, written under a
 * temporary name with mode 0444 and renamed (`writeResidentInboxFile`), `seq` taken in Valkey and raised in `messages.seq`
 * beside the folder before the file takes it (`residentInboxNextSeq`), `held()` asked before each file; then the store's fenced
 * `deliver` with that `seq`; then the `message-delivered` row. A file of that id already there (a crash between the
 * rename and the claim, or a claim the lease refused) counts as written: only the claim runs, under the file's own
 * number, so a message never reaches the resident under two. After each pass that read every record on the thread, the
 * folder holds the files of the messages still delivered to it and open, one each, and nothing else: one withdrawn (it
 * may have read it), answered, expired, refused or gone has its file removed, a second file of one message under
 * another number too (the one its record was delivered as stays), and so does a leftover temporary name.
 *
 * THE FILE: `{"v":1,"id","kind":"message","from":{"kind":"person","by"}|{"kind":"resident","name"},"at":<ISO>,
 * "replyTo":<id>|null,"text","framed"}`, `text` the stored text (scrubbed and at most 8 KiB) and `framed` the worker's
 * frame of it for a model (`frameResidentMessage`): a reader hands a model `framed`, never `text` alone.
 *
 * THE OUTBOX (`outbox`), on every tick while the container runs and once more at a segment's end after the container
 * stopped (`force`, read whatever its facts say): `<residentsDir>/<name>/pages/outbox.json`, read when its inode, size or
 * time moved since the last read that settled and answered everything it listed, and at least once a minute whatever
 * they say (`RESIDENT_OUTBOX_FULL_READ_MS`: a rewrite in place can keep all three), by the pins file's rule (`readResidentReservedFile`: no link followed, the open
 * file the checked one, at most `RESIDENT_OUTBOX_MAX_BYTES`). `{ "version": 1, "out": [entry] }`, at most
 * `RESIDENT_OUTBOX_ENTRIES_MAX` entries, each `{ "id", "reply": <message id>, "text" }`, `{ "id", "to": <resident>,
 * "text" }` or `{ "id", "read": {...} }`, `id` the resident's own (`RESIDENT_OUTBOX_ID_RE`), so the same file read again
 * sends nothing twice: each entry is settled in `resident:outbox:<name>` by the store's own write, and one settled is
 * skipped. A file that is not one is refused whole; an entry is judged on its own: one of no known shape
 * `outbox-invalid`, and the rest go on. An item `read` (issue #1263) goes to the reads runtime (`reads`,
 * resident-forge-read.mjs), which judges its free bounds and settles a refusal at once, answers the same item's file of
 * the last ten minutes, or takes it and reads the forge outside this pass; a taken one is left out of the answer until
 * its file is written, and its runtime then has the outbox read again (`settled`). A worker built without that runtime
 * refuses a `read` entry `not-built`. The text is cleaned of the secret values the container holds (`makeRedactor`, as
 * its pages are) before the store sees it.
 * A reply travels on its original's pair: it is declared where its original came from a person, or from a resident whose
 * pair to this one (the original's direction) both entries still name, and the recipient's worker judges it the same
 * way at its delivery (`residentMessageWayDeclared`). A send is declared where both entries name its pair now. Each
 * entry is audited (`message-sent`, `message-replied`, `message-refused` with its word), with the peer, the message's
 * id and its digest, never the text; a refusal past its sender's hour (the store's `over`) gets no row of its own, only
 * one summary row for that hour. Then the settlements of ids the file no longer lists are pruned, and the answer goes
 * into `/inbox/outbox.json`, whole by a rename, mode 0444, when it says something new (a write that failed leaves the
 * file to be read again on the next tick):
 * `{ "version": 1, "at", "out": [{ "id", "state": "sent" | "refused" | "read", "message"?, "reason"? }] }`, an entry whose id is
 * not one answered `{ "id": null, "index", "state": "refused", "reason": "outbox-invalid" }`; or `{ "version": 1, "at",
 * "refused": <why> }` for a file that is not one.
 *
 * Never throws for the store or the disk: a pass that fails is logged with a closed code and tried again on the next.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { makeRedactor } from "./redact-secrets.mjs";
import { RESIDENT_OUTBOX_ENTRIES_MAX, RESIDENT_OUTBOX_ID_RE } from "./resident-messages.mjs";
import { readResidentReservedFile } from "./resident-pins.mjs";
import { RESIDENT_ANSWER_FILE_RE, residentAnswerFileName, residentCounterLeftoverRe, residentInboxNextSeq, writeResidentInboxFile } from "./resident-questions.mjs";
import { residentNameProblem, residentPaths } from "./residents.mjs";
import { frameResidentMessage } from "./steer-framing.mjs";

/** The reserved name in `/pages` (never kept as a page) and in `/inbox` (the worker's answer). */
export const RESIDENT_OUTBOX_FILE = "outbox.json";
/** The most bytes the outbox file may hold: 16 entries of 8 KiB text with room for their JSON. Past it, refused unread. */
export const RESIDENT_OUTBOX_MAX_BYTES = 48 * 1024;
export const RESIDENT_OUTBOX_VERSION = 1;
export { RESIDENT_OUTBOX_ENTRIES_MAX, RESIDENT_OUTBOX_ID_RE };
/** A message file's own version. */
export const RESIDENT_MESSAGE_FILE_VERSION = 1;
/**
 * How long a holder's delivery pass may skip reading the thread while its counter has not moved: every write to a
 * record on it raises the counter, so a quiet tick reads one key. A full read at least this often still removes the file
 * of a person's message that expired (expiry is read, never written, so it moves no counter).
 */
export const RESIDENT_MESSAGES_FULL_PASS_MS = 300_000;
/**
 * How long the outbox may go unread while its inode, size and time stay the same: a minute. Those facts miss a rewrite
 * that keeps all three (the same size, in place, within the time's grain, or a time set back), so the file is read
 * whole at least this often whatever they say, and at a segment's end always.
 */
export const RESIDENT_OUTBOX_FULL_READ_MS = 60_000;
/** What the inbox says of an outbox file that is not one. */
export const RESIDENT_OUTBOX_REFUSED = `outbox.json must be {"version": 1, "out": [up to ${RESIDENT_OUTBOX_ENTRIES_MAX} of {"id", "reply", "text"}, {"id", "to", "text"} or {"id", "read"}]} of at most ${RESIDENT_OUTBOX_MAX_BYTES} bytes, each id 1 to 40 of a-z, 0-9, _ and -; nothing in it was sent`;
const ID_RE = /^[0-9a-f]{32}$/;
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * Whether the pair `from` to `to` is declared in `block` (the residents block of this worker's triggers file now): `to`
 * in `from`'s `messages.to` and `from` in `to`'s `messages.from`. The loader refuses a file where one side names a pair
 * the other does not (`checkMessages`), so this reads both only so a block it is handed can never open one side alone.
 */
export function residentPairDeclared(block, from, to) {
	if (!isPlain(block) || from === to || residentNameProblem(from) !== null || residentNameProblem(to) !== null) return false;
	const a = Object.hasOwn(block, from) ? block[from]?.messages : null;
	const b = Object.hasOwn(block, to) ? block[to]?.messages : null;
	return Array.isArray(a?.to) && a.to.includes(to) && Array.isArray(b?.from) && b.from.includes(from);
}

/**
 * Whether `record`, a message to `name`, came a way `block` still declares: a person's by `messages.people`; a
 * resident's by the pair in its own direction, sender to `name`; and a resident's answer (a record with `replyTo`, which
 * only a reply carries) by its original's pair, `name` to its sender, the direction the original came. A reply travels
 * on its original's pair, judged on each worker's own file: so a one-way pair carries its recipient's answers back, and
 * an answer is never accepted on the replier's worker and then refused on the recipient's.
 */
export function residentMessageWayDeclared(block, name, record) {
	if (record?.from?.kind === "person") return isPlain(block) && Object.hasOwn(block, name) && block[name]?.messages?.people === true;
	if (record?.from?.kind !== "resident") return false;
	return typeof record.replyTo === "string" ? residentPairDeclared(block, name, record.from.name) : residentPairDeclared(block, record.from.name, name);
}

/** A record's sender as an audit row names it: `{ kind, peer }`. */
const peerOf = (party) => (party?.kind === "person" ? { kind: "person", peer: party.by } : typeof party === "string" ? { kind: "resident", peer: party } : { kind: "resident", peer: party.name });

/** A message's file: `{ text }` (one JSON line) or null where its frame cannot be made. */
export function residentMessageFile(record) {
	const framed = frameResidentMessage({ from: record.from, replyTo: record.replyTo, text: record.text });
	if (framed === null) return null;
	const from = record.from.kind === "person" ? { kind: "person", by: record.from.by } : { kind: "resident", name: record.from.name };
	return { text: `${JSON.stringify({ v: RESIDENT_MESSAGE_FILE_VERSION, id: record.id, kind: "message", from, at: new Date(record.at).toISOString(), replyTo: record.replyTo, text: record.text, framed })}\n` };
}

/**
 * One outbox entry judged: `{ id, kind: "reply" | "to", target, text }` for one this worker sends, `{ id, refuse,
 * to?, replyTo?, text? }` for one it refuses (a recipient named where the entry names one, so the store keeps the
 * attempt on the sender's thread), or `{ index, invalidId: true }` for an entry whose id is not one.
 */
function outboxEntryOf(raw, index) {
	if (!isPlain(raw) || typeof raw.id !== "string" || !RESIDENT_OUTBOX_ID_RE.test(raw.id)) return { index, invalidId: true };
	const keys = Object.keys(raw).sort().join(",");
	const text = typeof raw.text === "string" ? raw.text : null;
	if (keys === "id,reply,text" && typeof raw.reply === "string" && ID_RE.test(raw.reply) && text !== null) return { id: raw.id, kind: "reply", target: raw.reply, text };
	if (keys === "id,text,to" && typeof raw.to === "string" && residentNameProblem(raw.to) === null && text !== null) return { id: raw.id, kind: "to", target: raw.to, text };
	// Issue #1263: an item read, judged by the reads runtime (resident-forge-read.mjs) where this worker has it, else
	// refused on its own, never the file.
	if (keys === "id,read") return { id: raw.id, kind: "read", read: raw.read, refuse: "not-built" };
	const to = typeof raw.to === "string" && residentNameProblem(raw.to) === null ? raw.to : null;
	const replyTo = to === null && typeof raw.reply === "string" && ID_RE.test(raw.reply) ? raw.reply : null;
	return { id: raw.id, refuse: "outbox-invalid", to, replyTo, text: text ?? "" };
}

/** The outbox file read: `{ entries }`, `{ refused }` (not one), `{ absent }`, `{ changing }` or `{ unreadable }`, with `source`. */
function readOutboxFile(dir, fs) {
	const got = readResidentReservedFile(dir, RESIDENT_OUTBOX_FILE, { maxBytes: RESIDENT_OUTBOX_MAX_BYTES, fs });
	if (got.absent || got.changing || got.unreadable) return got;
	if (got.refused) return { refused: got.refused };
	let raw;
	try {
		raw = JSON.parse(got.text);
	} catch {
		return { refused: "not-json", source: got.source };
	}
	if (!isPlain(raw) || Object.keys(raw).sort().join(",") !== "out,version" || raw.version !== RESIDENT_OUTBOX_VERSION || !Array.isArray(raw.out) || raw.out.length > RESIDENT_OUTBOX_ENTRIES_MAX) return { refused: "shape", source: got.source };
	return { entries: raw.out.map(outboxEntryOf), source: got.source };
}

/** A lease's fence as the store takes it, `{ key, value }`, or null for a lease that holds nothing now. */
function fenceOf(lease) {
	const value = typeof lease?.value === "function" ? lease.value() : null;
	return typeof lease?.key === "string" && typeof value === "string" && value !== "" ? { key: lease.key, value } : null;
}

/**
 * The holder's seam (start.mjs wires it; the supervisor asks it). `store` is `makeResidentMessages`'s, `seqs` `makeResidentInboxSeq`'s, `residentsDir`
 * `PI_RESIDENTS_DIR`, `audit` `makeResidentAudit`'s, `host` this worker's name (the records' and the rows'), `reads` the
 * item reads runtime (`makeResidentForgeRead`'s, issue #1263) or null for a build without it. Each method
 * answers counts, `{ fenced: true }` where the lease was no longer held, `{ skipped: true }` where nothing changed, or
 * `{ failed: code }`.
 */
export function makeResidentMessageFlow({ store, seqs, residentsDir, audit, host, reads = null, now = () => Date.now(), fs = nodeFs, log = () => {} } = {}) {
	if (!store || typeof seqs?.take !== "function" || typeof residentsDir !== "string" || residentsDir === "" || typeof audit?.append !== "function" || typeof host !== "string") throw new TypeError("makeResidentMessageFlow needs the message store, the inbox numbers, the residents directory, the audit and the host");
	/** Name -> `{ version, judged, at }`: the thread's counter before this process's last full delivery pass, what it judged by, when. */
	const passed = new Map();
	/** Name -> a number this process took for a message and could write no file with (`residentInboxNextSeq`). */
	const unused = new Map();
	/** Name -> `{ source, at }`: the outbox file's facts (or `"absent"`) at its last read that settled and answered every entry. */
	const outboxSeen = new Map();
	/** Name -> the UTC hour whose one summary row was written for its refusals past the hour (`over`). */
	const overSaid = new Map();
	/** Name -> the last answer written, without its time, so the same answer is not written again. */
	const said = new Map();
	/** The residents whose `messages.seq` leftovers this process removed. */
	const counterSwept = new Set();

	const row = (fields) => {
		try {
			audit.append({ by: host, ...fields });
		} catch (error) {
			log("resident_audit_unwritable", { name: fields.name, event: fields.event, code: codeOf(error) });
		}
	};
	const removeQuietly = (path) => {
		try {
			fs.rmSync(path, { force: true });
			return true;
		} catch (error) {
			log("resident_message_unremoved", { code: codeOf(error) });
			return false;
		}
	};
	/**
	 * The message files in a folder, id -> `{ seq, name }` (the lowest number where one id has several), every other file
	 * of an id that has more than one (`copies`), and the temporary names a crash left; none for a folder not made.
	 */
	const listFolder = (dir) => {
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch (error) {
			if (error?.code === "ENOENT") return { files: new Map(), copies: [], leftovers: [] };
			throw error;
		}
		const files = new Map();
		const copies = [];
		const leftovers = [];
		for (const file of names.sort()) {
			const m = RESIDENT_ANSWER_FILE_RE.exec(file);
			if (m) {
				const found = { id: m[2], seq: Number(m[1]), name: file };
				if (files.has(found.id)) copies.push(found);
				else files.set(found.id, found);
			} else if (file.startsWith(".") && file.endsWith(".tmp")) leftovers.push(file);
		}
		return { files, copies, leftovers };
	};
	/** A counter leftover beside the folder (`.messages.seq.<hex>`), removed at this process's first pass for each resident. */
	const sweepCounterLeftovers = (paths, name) => {
		if (counterSwept.has(name)) return;
		let names;
		try {
			names = fs.readdirSync(paths.dir);
		} catch (error) {
			if (error?.code !== "ENOENT") log("resident_message_unremoved", { code: codeOf(error) });
			return;
		}
		const re = residentCounterLeftoverRe(paths.messagesSeq);
		let all = true;
		for (const file of names) if (re.test(file) && !removeQuietly(join(paths.dir, file))) all = false;
		if (all) counterSwept.add(name);
	};

	/**
	 * Write the outbox's answer into `inbox` whole, 0444 by a rename, when it says something new. True when the answer
	 * is there (written now, or said already); false when it could not be written, so the caller reads the outbox again
	 * on the next tick rather than leave the resident without the answer its next write needs.
	 */
	const answer = (name, inbox, body, held) => {
		const key = JSON.stringify(body);
		if (said.get(name) === key) return true;
		if (!held()) return false;
		try {
			fs.mkdirSync(inbox, { recursive: true, mode: 0o700 });
			writeResidentInboxFile(inbox, RESIDENT_OUTBOX_FILE, `${JSON.stringify({ version: RESIDENT_OUTBOX_VERSION, at: new Date(now()).toISOString(), ...body })}\n`, { fs });
			said.set(name, key);
			return true;
		} catch (error) {
			log("resident_outbox_unanswered", { name, code: codeOf(error) });
			return false;
		}
	};
	/**
	 * A refusal's audit row, bounded as the store bounds a refused attempt: one row for each refusal inside its sender's
	 * hour (the store counted it), and once the store answers one past it (`over`), one summary row for that UTC hour,
	 * reason `rate`, and none for the rest of it.
	 */
	const refusalRow = (fields, over) => {
		if (!over) return row({ event: "message-refused", ...fields });
		const hour = new Date(now()).toISOString().slice(0, 13);
		if (overSaid.get(fields.name) === hour) return;
		overSaid.set(fields.name, hour);
		row({ event: "message-refused", name: fields.name, reason: "rate" });
	};

	return {
		/**
		 * The messages to `name` into its `/inbox/messages`, judged against `block` (the residents block now; `entry` is
		 * `name`'s in it), then claimed behind `lease`. `held()` is asked before each file. `{ delivered, refused, removed,
		 * failed }`, `{ skipped: true }`, `{ fenced: true }` or `{ failed }`.
		 */
		async deliver({ name, block, lease, held = () => true, force = false } = {}) {
			const fence = fenceOf(lease);
			if (fence === null || !held()) return { fenced: true };
			// What a judgment reads in the file: the entry's own `messages`, and every resident it shares a pair with, each
			// direction (a message comes on the pair to it, an answer on the pair from it).
			const others = Object.keys(isPlain(block) ? block : {});
			const judged = JSON.stringify([isPlain(block) && Object.hasOwn(block, name) ? (block[name]?.messages ?? null) : null, others.filter((other) => residentPairDeclared(block, other, name)).sort(), others.filter((other) => residentPairDeclared(block, name, other)).sort()]);
			const stamp = await store.version(name);
			const last = passed.get(name);
			const at = now();
			if (!force && stamp.ok && last !== undefined && last.version === stamp.version && last.judged === judged && at >= last.at && at - last.at < RESIDENT_MESSAGES_FULL_PASS_MS) return { skipped: true };
			const read = await store.addressed(name, { now: at });
			if (!read.ok) return { failed: read.error ?? read.refused ?? "message-store-error" };
			let paths;
			let folder;
			try {
				paths = residentPaths(residentsDir, name);
				folder = listFolder(paths.messages);
			} catch (error) {
				log("resident_inbox_unwritable", { name, code: codeOf(error) });
				return { failed: codeOf(error) };
			}
			for (const leftover of folder.leftovers) removeQuietly(join(paths.messages, leftover));
			sweepCounterLeftovers(paths, name);
			const counts = { delivered: 0, refused: 0, removed: 0, failed: 0 };
			// The files this pass keeps: each message delivered to it and still open (not answered, withdrawn or expired).
			const keep = new Set(read.records.filter((r) => r.state === "delivered").map((r) => r.id));
			// One file per message: where an id has several, the one under the number its record was delivered as.
			for (const r of read.records) {
				const kept = folder.files.get(r.id);
				const own = Number.isSafeInteger(r.seq) && kept !== undefined && kept.seq !== r.seq ? folder.copies.find((c) => c.id === r.id && c.seq === r.seq) : undefined;
				if (own !== undefined) {
					folder.copies.splice(folder.copies.indexOf(own), 1, kept);
					folder.files.set(r.id, own);
				}
			}
			for (const record of read.records.filter((r) => r.state === "queued")) {
				const { kind, peer } = peerOf(record.from);
				if (!residentMessageWayDeclared(block, name, record)) {
					// The way it came is no longer declared (the entry dropped `people`, or a pair): refused, never delivered.
					if (!held()) return { ...counts, fenced: true };
					// A refusal stores no seq: the file's own number where a crash left one, else 1, which the store never keeps.
					const out = await store.deliver({ name, id: record.id, seq: folder.files.get(record.id)?.seq ?? 1, host, declared: false, fence });
					if (out.refused === "fenced") return { ...counts, fenced: true };
					if (out.refused === "not-declared") {
						counts.refused++;
						row({ event: "message-refused", name, reason: "not-declared", kind, peer, message: record.id, digest: record.digest });
					} else if (out.error) counts.failed++;
					continue;
				}
				const file = residentMessageFile(record);
				if (file === null) {
					counts.failed++;
					log("resident_message_unwritable", { name, code: "message-invalid" });
					continue;
				}
				let seq = folder.files.get(record.id)?.seq;
				if (seq === undefined) {
					if (!held()) return { ...counts, fenced: true };
					try {
						fs.mkdirSync(paths.messages, { recursive: true, mode: 0o700 });
						seq = await residentInboxNextSeq(paths.messagesSeq, folder.files, { seqs, name, kind: "messages", delivered: read.records.map((r) => r.seq), unused, fs });
						if (!held()) return { ...counts, fenced: true };
						const fileName = residentAnswerFileName(seq, record.id);
						writeResidentInboxFile(paths.messages, fileName, file.text, { fs });
						unused.delete(name);
						folder.files.set(record.id, { seq, name: fileName });
					} catch (error) {
						counts.failed++;
						log("resident_message_unwritable", { name, code: codeOf(error) });
						continue;
					}
				}
				const out = await store.deliver({ name, id: record.id, seq, host, declared: true, fence });
				if (out.refused === "fenced") {
					// The lease lapsed between the check and the claim: the file stays, since the resident may have read it. The
					// next holder on this host finds it by its id and only claims it, under the same number.
					return { ...counts, fenced: true };
				}
				if (out.ok) {
					keep.add(record.id);
					counts.delivered++;
					row({ event: "message-delivered", name, kind, peer, message: record.id, digest: record.digest });
				} else if (out.error) {
					// Valkey did not answer: the record is still queued, and its file waits for the next pass's claim.
					keep.add(record.id);
					counts.failed++;
				}
				// Any other word: the record moved since it was read (withdrawn, expired, gone), so its file answers nothing.
			}
			// A record this build could not read, or one past the read's bound, may own a file: nothing is removed then.
			if (read.unreadable === 0 && read.complete !== false) {
				for (const [id, f] of folder.files) if (!keep.has(id) && removeQuietly(join(paths.messages, f.name))) counts.removed++;
				// And every second file of one message, so a message is never in the folder under two numbers.
				for (const c of folder.copies) if (removeQuietly(join(paths.messages, c.name))) counts.removed++;
			}
			if (counts.delivered > 0) log("resident_messages_delivered", { name, count: counts.delivered });
			// The counter read BEFORE this pass: its own writes raised it, so the next tick reads once more, then rests.
			if (stamp.ok && counts.failed === 0) passed.set(name, { version: stamp.version, judged, at });
			else passed.delete(name);
			return counts;
		},

		/**
		 * `name`'s `/pages/outbox.json` read and settled, behind `lease`, against `block` (its own entry and its peers'),
		 * each text cleaned of `secretValues` first. `{ sent, refused, failed }`, `{ skipped: true }` (unchanged since its
		 * last settled read less than `RESIDENT_OUTBOX_FULL_READ_MS` ago, or being written), `{ fenced: true }` or
		 * `{ failed }`. `force` (a segment's end) reads it whatever its facts say.
		 */
		async outbox({ name, block, lease, held = () => true, secretValues = [], force = false } = {}) {
			const fence = fenceOf(lease);
			if (fence === null || !held()) return { fenced: true };
			let paths;
			try {
				paths = residentPaths(residentsDir, name);
			} catch {
				return { failed: "invalid" };
			}
			// Read only when it moved: the file's inode, size and time, as the pages pass tells a file it read already.
			let source;
			try {
				const st = fs.lstatSync(join(paths.pages, RESIDENT_OUTBOX_FILE));
				source = `${st.ino}:${st.size}:${st.mtimeMs}`;
			} catch (error) {
				if (error?.code !== "ENOENT") {
					log("resident_outbox_unread", { name, code: codeOf(error) });
					return { failed: codeOf(error) };
				}
				source = "absent";
			}
			const seen = outboxSeen.get(name);
			// No outbox stays none: a file that is not there cannot have been rewritten unseen.
			if (!force && seen !== undefined && seen.source === source && (source === "absent" || (now() >= seen.at && now() - seen.at < RESIDENT_OUTBOX_FULL_READ_MS))) return { skipped: true };
			const file = readOutboxFile(paths.pages, fs);
			if (file.changing) return { skipped: true };
			// The facts of the file this read took, so a file that moved between the look above and the read is read again.
			if (file.source) source = `${file.source.ino}:${file.source.size}:${file.source.mtimeMs}`;
			if (file.unreadable) {
				log("resident_outbox_unread", { name, code: file.unreadable });
				return { failed: file.unreadable };
			}
			if (file.absent) {
				// No outbox asks for nothing, and keeps no settlement: an id it lists again later is a new entry.
				const pruned = await store.pruneOutbox({ name, keep: [], fence });
				if (pruned.refused === "fenced") return { fenced: true };
				if (pruned.ok) outboxSeen.set(name, { source, at: now() });
				return { sent: 0, refused: 0, failed: pruned.ok ? 0 : 1 };
			}
			if (file.refused) {
				if (seen?.source !== source) log("resident_outbox_refused", { name, why: file.refused });
				if (answer(name, paths.inbox, { refused: RESIDENT_OUTBOX_REFUSED }, held)) outboxSeen.set(name, { source, at: now() });
				return { sent: 0, refused: 1, failed: 0 };
			}
			const listed = await store.outboxSettlements(name);
			if (!listed.ok) return { failed: listed.error ?? listed.refused ?? "message-store-error" };
			const settled = new Set(Object.keys(listed.settlements));
			const redact = makeRedactor({ values: secretValues });
			const counts = { sent: 0, refused: 0, failed: 0 };
			/** Issue #1263: the `read` entries taken and not yet answered, or waiting to be taken: left out of the answer. */
			const pending = new Set();
			for (const entry of file.entries) {
				if (entry.invalidId || settled.has(entry.id)) continue;
				// Asked before each write, so a holder whose lease lapsed sends nothing more.
				if (!held()) return { ...counts, fenced: true };
				settled.add(entry.id);
				// (Without the runtime, its `refuse`, `not-built`, settles it below as any entry refused for itself.)
				if (entry.kind === "read" && reads !== null) {
					// Issue #1263: the reads runtime judges it, every free bound first, and reads the item outside this pass; once
					// it has its answer, the outbox is read again on the next tick and the answer says so.
					let got;
					try {
						got = await reads.take({ name, id: entry.id, read: entry.read, entry: isPlain(block) && Object.hasOwn(block, name) ? block[name] : null, lease, held, secretValues, settled: () => outboxSeen.delete(name) });
					} catch (error) {
						got = { failed: codeOf(error) };
					}
					if (got?.fenced) return { ...counts, fenced: true };
					if (got?.pending || got?.busy) pending.add(entry.id);
					else if (got?.answered === "read") counts.read = (counts.read ?? 0) + 1;
					else if (got?.answered === "refused") counts.refused++;
					else if (!got?.settled) counts.failed++;
					continue;
				}
				const text = typeof entry.text === "string" ? redact(entry.text) : "";
				const digest = sha256(text);
				let out;
				let peer = null;
				if (entry.refuse && (entry.to || entry.replyTo)) {
					peer = entry.to ? { kind: "resident", peer: entry.to } : null;
					out = await store.refuse({ from: name, to: entry.to ?? null, replyTo: entry.replyTo ?? null, reason: entry.refuse, text, host, fence, outbox: entry.id });
				} else if (entry.refuse) {
					out = await store.settleOutbox({ name, outbox: entry.id, reason: entry.refuse, fence });
				} else if (entry.kind === "to") {
					peer = { kind: "resident", peer: entry.target };
					out = await store.send({ from: name, to: entry.target, text, declared: residentPairDeclared(block, name, entry.target), host, fence, outbox: entry.id });
				} else {
					// An answer goes back the way its original came: to a resident only while that pair is still declared.
					const original = await store.read(entry.target);
					if (original.error) {
						counts.failed++;
						continue;
					}
					const from = original.record?.from ?? null;
					if (from !== null) peer = peerOf(from);
					const declared = from !== null && (from.kind === "person" || residentPairDeclared(block, from.name, name));
					out = await store.reply({ name, replyTo: entry.target, text, host, declared, fence, outbox: entry.id });
				}
				if (out.refused === "fenced") return { ...counts, fenced: true };
				if (out.refused === "settled") continue;
				// An original this build cannot read (a newer release's record, or one broken): its word is this build's
				// answer for good, settled so the same file is not asked again every tick.
				if (out.refused === "state-invalid" || out.refused === "newer") {
					const word = out.refused;
					out = await store.settleOutbox({ name, outbox: entry.id, reason: word, fence });
					if (out.refused === "fenced") return { ...counts, fenced: true };
					if (out.ok) out = { refused: word };
				}
				if (out.error || out.refused === "state-invalid" || out.refused === "newer" || out.refused === "invalid") {
					counts.failed++;
					continue;
				}
				const record = out.record ?? null;
				const to = record !== null ? peerOf(record.to) : peer;
				const fields = { name, ...(to !== null ? to : {}), ...(record !== null ? { message: record.id, digest: record.digest } : { digest }) };
				if (out.ok && (out.result === "queued" || out.result === "answered")) {
					counts.sent++;
					row({ event: out.result === "answered" ? "message-replied" : "message-sent", ...fields });
				} else {
					counts.refused++;
					refusalRow({ reason: entry.refuse ?? out.refused ?? "outbox-invalid", ...fields }, out.over === true);
				}
			}
			// The settlements now, for the answer, then those of ids the file no longer lists dropped.
			const now2 = await store.outboxSettlements(name);
			if (!now2.ok) return { ...counts, failed: counts.failed + 1 };
			const ids = [...new Set(file.entries.filter((e) => !e.invalidId).map((e) => e.id))];
			const pruned = await store.pruneOutbox({ name, keep: ids, fence });
			if (pruned.refused === "fenced") return { ...counts, fenced: true };
			const out = file.entries.filter((e) => e.invalidId || !pending.has(e.id)).map((e) => (e.invalidId ? { id: null, index: e.index, state: "refused", reason: "outbox-invalid" } : now2.settlements[e.id] ? { id: e.id, ...now2.settlements[e.id] } : null));
			// Every entry settled and the answer there: the file is read again once it moves, or a minute on. An answer that
			// could not be written is tried again on the next tick, since the resident's next write waits on it.
			// Issue #1263: while an item read is taken and unanswered, or waits to be taken, the file is read again on every
			// tick, not only once it moves: its answer may land at any moment, between this pass's reads included.
			if (counts.failed === 0 && pruned.ok && out.every((o) => o !== null) && answer(name, paths.inbox, { out }, held) && pending.size === 0) outboxSeen.set(name, { source, at: now() });
			return counts;
		},

		/**
		 * `name`'s outbox settlements dropped, behind `lease`: its entry no longer declares `messages`, or is gone, so no
		 * outbox of its is read again and nothing is left to guard. `{ ok }`, `{ fenced: true }` or `{ failed }`.
		 */
		async clearOutbox({ name, lease } = {}) {
			const fence = fenceOf(lease);
			if (fence === null) return { fenced: true };
			outboxSeen.delete(name);
			// Issue #1263: and what its reads runtime still holds for it: an entry that no longer declares forgeRead reads none.
			reads?.forget?.(name);
			const out = await store.pruneOutbox({ name, keep: [], fence });
			if (out.refused === "fenced") return { fenced: true };
			return out.ok ? { ok: true } : { failed: out.error ?? out.refused ?? "message-store-error" };
		},

		/** Forget what this process remembers of `name`: a new holder, or a resident gone. */
		forget(name) {
			reads?.forget?.(name);
			passed.delete(name);
			outboxSeen.delete(name);
			said.delete(name);
			overSaid.delete(name);
		},
	};
}
