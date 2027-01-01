/**
 * A resident's questions (issue #1166, `INT-RESIDENT-RUNTIME-CONTRACT` "Its questions", `INT-STEER-INBOX-CONTRACT` "A
 * resident's answers"): what the resident's lease holder does with the `question` blocks of its living page, and with
 * the answers a person gives them on a console. Every write is the question store's (question-record.mjs), behind the
 * holder's lease, so a holder that lost its lease changes nothing; the supervisor asks this module only while it holds
 * the lease, and only for an entry whose `pages.questions` is true.
 *
 *   - `sync`: on each page read whose page changed, the page's questions to their records. A record whose block left the
 *     page goes first (an open one withdrawn, an answered or delivered one closed, both with cause `page`), so the store's
 *     open cap never takes one question for another; then every block is published, its digest the record's
 *     `askedRunId`, so a block read again changes nothing and a changed one asks again with a new generation. A resident
 *     opens at most `QUESTION_RESIDENT_OPENS_MAX` an hour: past it each block it would open waits, the pass goes on with
 *     the rest (a reworded question is asked again whatever the bound) and says how many wait (`limited`, logged once,
 *     `resident_questions_limited`), and the next read asks them once the hour lets it.
 *   - `deliver`: on every tick while the container runs, and right before each start (so a stopped resident's answer
 *     waits for its next start, its record `answered` until then; the records read only when the resident's `v` moved, at
 *     least every `RESIDENT_ANSWERS_FULL_PASS_MS`, and always before a start), each answered record becomes a file in the resident's
 *     `/inbox` folder, then the record moves to claimed (`deliver`, `{ seq, at }`). The file first: written under a
 *     temporary name, mode 0444, and renamed, so the resident never reads half of one; a file of the same answer already
 *     there (a crash between the rename and the move, or a move the lease refused) counts as written, and only the move
 *     runs. Its sequence is one past the highest that Valkey, the counter file beside the folder (`inbox.seq`, never
 *     mounted) and the files there know, taken in Valkey (resident-seq.mjs, issue #1761) and written to the counter before the
 *     file is, so no number is ever used twice, a removed file's included, also where the folder was emptied. After each pass the folder holds the
 *     files of the answers still owed or delivered to a question on the page, and nothing else: every file whose id
 *     names no answered or delivered record of the resident goes (a closed, withdrawn, expired or asked-again
 *     question's, and one an earlier life of the same key left).
 *   - `withdrawAll`: the entry lost `questions`, or went: its open and answered records are withdrawn with cause
 *     `policy` (a delivered one stays, with its file).
 *
 * THE FILE, `<seq:06d>-<id>.json` (the job inbox's name rule, inbox.mjs `INBOX_FILE_PATTERN`): `{"v":1,"id","mode":
 * "answer","source":"console","content":{"key","generation","answer"}}`, `id` the first 32 hex of
 * `sha256("<record id>:<firstAskedAt>:<generation>")` (`residentAnswerId`) and `answer` one of `{"choice": key}`,
 * `{"approve": true}`, `{"decline": reason}` and `{"text": text}`, the text and the reason cleaned as every answer is
 * (`scrubAnswerText`) and at most `ANSWER_TEXT_MAX_BYTES` (8 KiB). Issue #1462: a To do's is its report, `{"report":
 * {"outcome", "reference"?, "date"?, "note"?}, "ticked": [<step>, ...], "ordered"?: {"day", "note"?}}`, `ticked` the steps a
 * person ticked (from 1, in order), `ordered` the day a person said it is ordered until and their note, where they said so
 * before reporting it: what a job's run reads of a To do, never a reminder's note. Issue #1653: where a page of version 5 asked for a
 * photo and a person added one, `report.photo` is its path in the resident's own `/inbox`, `<seq:06d>-<id>.jpg` (or .png, .webp) beside the
 * answer, read-only, written before it and removed after it; null where it is no longer kept. The runner's steer reader never reads it: a
 * resident's container refuses `PI_STEER`, and only the resident's own code reads its `/inbox`.
 *
 * Never throws for the store or the disk: a pass that fails is logged with a closed code and tried again on the next.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename, dirname, join } from "node:path";
import { ANSWER_TEXT_MAX_BYTES, scrubAnswerText } from "./console-answer.mjs";
import { todoPlaceOf } from "./needs-person-events.mjs";
import { residentQuestionId } from "./question-record.mjs";
import { residentRequestForge } from "./resident-page.mjs";
import { askPictureBytes, askPictureCount } from "./resident-pictures.mjs";
import { scrubRequest } from "./request-fields.mjs";
import { REDACTED } from "./redact-secrets.mjs";
import { requestStepDo, requestStepPoints } from "./request-contract.mjs";
import { isTodo, normalizeTodoReport, todoDayOf, todoHoldStands } from "./question-todo.mjs";
import { residentPaths } from "./residents.mjs";
import { TODO_PHOTO_TYPES } from "./todo-photo.mjs";

/**
 * Issue #1495: a page's request as its question is stored, the parts a secret stood in held back. The page was cleaned of the
 * resident's secret values when it was judged, so a value stands as the redactor's mark (`REDACTED`): a link or a block whose
 * address or ref holds one no longer points where the resident meant, and is held back as a job's request holds one back
 * (`scrubRequest`), and every mark is counted (`held`), which the console says under the request (`pageRequestHtml`). Then the request is scrubbed as a job's is.
 */
export function storedPageRequest(request, forge) {
	if (request === null || typeof request !== "object") return null;
	const marked = (v) => typeof v === "string" && v.includes(REDACTED);
	const links = Array.isArray(request.links) ? request.links.filter((l) => !marked(l?.url)) : null;
	const blocks = Array.isArray(request.blocks) ? request.blocks.filter((b) => !marked(b?.ref)) : null;
	const { links: _l, blocks: _b, ...rest } = request;
	const kept = { ...rest, ...(links !== null && links.length > 0 ? { links } : {}), ...(blocks !== null && blocks.length > 0 ? { blocks } : {}) };
	const out = scrubRequest(kept, { forge, kind: "question" });
	if (out === null) return null;
	const secrets = JSON.stringify(request).split(REDACTED).length - 1;
	const heldLinks = (request.links?.length ?? 0) - (links?.length ?? 0);
	const heldBlocks = (request.blocks?.length ?? 0) - (blocks?.length ?? 0);
	if (secrets > 0 || heldLinks > 0 || heldBlocks > 0) out.held = { secrets: Math.max(secrets, out.held?.secrets ?? 0), links: heldLinks + (out.held?.links ?? 0), ...(heldBlocks + (out.held?.blocks ?? 0) > 0 ? { blocks: heldBlocks + (out.held?.blocks ?? 0) } : {}) };
	return out;
}

/**
 * How long a holder's delivery pass may skip reading its resident's records while their `v` (`residentVersion`) has not
 * moved: every write to one of them raises it (an answer, a delivery, a block opened, withdrawn or closed), so a tick
 * with nothing new reads one small field instead of every record. A full read at least this often still finds an
 * answer a console of an earlier release bound without raising it, and a delivered record whose time to live ran out.
 */
export const RESIDENT_ANSWERS_FULL_PASS_MS = 300_000;
/** An answer's file name in a resident's `/inbox`: the job inbox's rule, a six-digit sequence and a 32-hex id. */
export const RESIDENT_ANSWER_FILE_RE = /^(\d{6})-([0-9a-f]{32})\.json$/;
/** The photo beside an answer (issue #1653): the answer's own name, with the end of what it is. */
const RESIDENT_ANSWER_PHOTO_RE = new RegExp(`^(\\d{6}-[0-9a-f]{32})\\.(?:${Object.values(TODO_PHOTO_TYPES).join("|")})$`);
/** Where a resident's container has its `/inbox` (resident-container.mjs mounts it there). */
const INBOX_IN_CONTAINER = "/inbox";
/** The file's own version, and the highest sequence its six digits hold. */
export const RESIDENT_ANSWER_FILE_VERSION = 1;
export const RESIDENT_ANSWER_SEQ_MAX = 999_999;
const COUNTER_RE = /^(\d{1,6})\n?$/;
/**
 * A counter's temporary name beside it (`residentInboxNextSeq`), as a crash between its write and its rename leaves it:
 * `.<counter's name>.<12 hex>`, `.inbox.seq.<hex>` for the answers' and (issue #1266) `.messages.seq.<hex>` for the
 * messages'.
 */
export function residentCounterLeftoverRe(counterPath) {
	return new RegExp(`^\\.${basename(counterPath).replace(/[.]/g, "\\.")}\\.[0-9a-f]{12}$`);
}

/**
 * The next sequence of a resident's inbox folder: one past the highest of its counter (`counterPath`, beside the folder,
 * never mounted), every file's (`files`, id -> `{ seq }`), those its records say were `delivered`, and Valkey's (`seqs`,
 * resident-seq.mjs), taken in Valkey first (issue #1761: the folder may be emptied, or another host's) and written to the
 * counter (a temporary name, then a rename) before any file takes it, so no number is ever used twice, a removed file's
 * included. A counter that is not one stops delivery (a person looks): guessing from the files alone could use a removed
 * file's number again. Where Valkey does not answer, nothing is delivered in this pass. Shared by the answers (`inbox.seq`)
 * and, since issue #1266, the messages (`messages.seq`). `unused` (name -> number) is what this process took and no file came of, which it
 * asks for again: a full disk would else use one up at every try, every few seconds. The caller takes it out once its file is written.
 */
export async function residentInboxNextSeq(counterPath, files, { seqs, name, kind, delivered = [], unused = new Map(), fs = nodeFs } = {}) {
	let counted = 0;
	try {
		const raw = fs.readFileSync(counterPath, "utf8");
		const m = COUNTER_RE.exec(raw);
		if (!m) throw Object.assign(new Error("the inbox counter is not a number"), { code: "counter-invalid" });
		counted = Number(m[1]);
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
	}
	const known = Math.max(0, ...[...files.values()].map((f) => f.seq), ...delivered.filter((n) => Number.isSafeInteger(n) && n > 0 && n <= RESIDENT_ANSWER_SEQ_MAX));
	const left = unused.get(name);
	const seq = await seqs.take({ name, kind, floor: Math.max(counted, known), max: RESIDENT_ANSWER_SEQ_MAX, again: left > known && left >= counted ? left : null });
	unused.set(name, seq);
	if (seq === counted) return seq;
	const tmp = join(dirname(counterPath), `.${basename(counterPath)}.${randomBytes(6).toString("hex")}`);
	try {
		fs.writeFileSync(tmp, `${seq}\n`, { mode: 0o600, flag: "wx" });
		fs.renameSync(tmp, counterPath);
	} catch (error) {
		try {
			fs.rmSync(tmp, { force: true });
		} catch {
			// what is left is a counter leftover, which the next process's first pass removes
		}
		throw error;
	}
	return seq;
}

/**
 * Write one file into a resident's read-only inbox folder `dir` as `name`: a temporary name with a leading dot and a
 * `.tmp` end, mode 0444, then renamed into place, so the resident never reads half of one. Shared by the answers and,
 * since issue #1266, the messages.
 */
export function writeResidentInboxFile(dir, name, text, { fs = nodeFs } = {}) {
	const tmp = join(dir, `.${randomBytes(6).toString("hex")}.tmp`);
	try {
		fs.writeFileSync(tmp, text, { mode: 0o444, flag: "wx" });
		fs.chmodSync(tmp, 0o444);
		fs.renameSync(tmp, join(dir, name));
	} catch (error) {
		try {
			fs.rmSync(tmp, { force: true });
		} catch {
			// what is left has a leading dot and a .tmp end, and the next pass removes it
		}
		throw error;
	}
}
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * The answer's id in its file: the first 32 hex of `sha256("<record id>:<firstAskedAt>:<generation>")`, one per record,
 * life and generation, or null for a record without them. The record's id is a digest of the resident's name and the
 * block's key, and its generation starts at 1 again when an expired record is gone and the block asks once more;
 * `firstAskedAt`, set when the record is made and kept for as long as it lives, keeps that new life's file from being
 * taken for a file an earlier life left.
 */
export function residentAnswerId(recordId, firstAskedAt, generation) {
	if (typeof recordId !== "string" || recordId === "" || !Number.isSafeInteger(firstAskedAt) || !Number.isSafeInteger(generation)) return null;
	return createHash("sha256").update(`${recordId}:${firstAskedAt}:${generation}`).digest("hex").slice(0, 32);
}

/** `<seq:06d>-<id>.json`. */
export function residentAnswerFileName(seq, id) {
	return `${String(seq).padStart(6, "0")}-${id}.json`;
}
/** `<seq:06d>-<id>.<jpg, png or webp>`, the photo of that answer (issue #1653). */
export const residentAnswerPhotoName = (seq, id, type) => `${String(seq).padStart(6, "0")}-${id}.${TODO_PHOTO_TYPES[type]}`;

/**
 * The answer an answered record carries, as its file says it, or null where the record holds none this release writes:
 * `{ choice }` on a choice question, `{ approve: true }` or `{ decline: reason }` on an approve-decline one, `{ text }`
 * on a free-text one. The text and the reason cleaned (`scrubAnswerText`) and at most `ANSWER_TEXT_MAX_BYTES`: one past
 * it is refused, never cut, since a cut answer is one the person did not give. A To do (issue #1462) carries its report, its
 * ticks and an order a person said stands (`residentTodoAnswerOf`), never its note taken for a text answer.
 */
export function residentAnswerOf(record) {
	const a = record?.answer;
	if (!a || typeof a !== "object") return null;
	const bounded = (text) => {
		const clean = scrubAnswerText(typeof text === "string" ? text : "");
		return Buffer.byteLength(clean, "utf8") <= ANSWER_TEXT_MAX_BYTES ? clean : null;
	};
	if (isTodo(record)) return residentTodoAnswerOf(record, bounded);
	if (record.options === "choice") return typeof a.choice === "string" && a.choice !== "" ? { choice: a.choice } : null;
	if (record.options === "approve-decline") {
		if (a.decision === "approved") return { approve: true };
		if (a.decision !== "declined") return null;
		const reason = bounded(a.text);
		return reason === null ? null : { decline: reason.trim() };
	}
	const text = bounded(a.text);
	return text === null || text.trim() === "" ? null : { text };
}

/**
 * Issue #1462: a reported To do as its file says it: its report as the store kept it (the note is the answer's text, cleaned
 * and bounded as every answer's), the steps a person ticked, and the order they said stands: a hold of kind `ordered` that a
 * report did not end, with its day and its note. A reminder is the person's own and never reaches the resident. Null for a
 * record whose report is not one this release writes.
 */
function residentTodoAnswerOf(record, bounded) {
	const a = record.answer;
	const note = bounded(typeof a.text === "string" ? a.text : "");
	if (note === null) return null;
	const report = normalizeTodoReport({ ...(a.report ?? {}), ...(note.trim() !== "" ? { note } : {}) });
	if (report === null) return null;
	const marks = Array.isArray(record.ticks) ? record.ticks : [];
	// Issue #1743: the step a person said was over already, where one was; those after it were ticked by nobody.
	const over = marks.find((t) => Number.isSafeInteger(t?.skip))?.skip;
	const ticked = marks.filter((t) => t?.skip === undefined).map((t) => t?.step).filter((step) => Number.isSafeInteger(step)).sort((x, y) => x - y);
	// Issue #1872: one step has no box, so that it is done is what the report itself says.
	if (report.outcome === "done" && record.todo?.steps?.length === 1 && marks.length === 0) ticked.push(1);
	const hold = record.hold;
	const ordered = hold && hold.kind === "ordered" && todoHoldStands(record) && Number.isSafeInteger(hold.until) ? { day: todoDayOf(hold.until), ...(typeof hold.note === "string" && hold.note !== "" ? { note: hold.note } : {}) } : null;
	// Issue #1743: steps pi wrote anew are not the page's own, and the numbers are of these. What each says to do, never its command: the resident wrote none of it.
	const steps = record.restepped && Array.isArray(record.todo?.steps) ? record.todo.steps.map(requestStepDo) : null;
	return { report, ticked, ...(over !== undefined ? { over } : {}), ...(steps !== null ? { steps } : {}), ...(ordered !== null ? { ordered } : {}) };
}

/**
 * The file of an answered record: `{ id, text }` (its bytes, one JSON line), or null where `residentAnswerOf` has none. A report that names a photo
 * (issue #1653) says the path the resident opens it at, `photo`, or null where it is no longer kept: the digest it was kept by is nothing to a reader.
 */
export function residentAnswerFile(record, { photo = null } = {}) {
	const answer = residentAnswerOf(record);
	if (answer?.report?.photo !== undefined) answer.report = { ...answer.report, photo };
	const id = answer === null ? null : residentAnswerId(record.id, record.firstAskedAt, record.generation);
	if (id === null) return null;
	return { id, text: `${JSON.stringify({ v: RESIDENT_ANSWER_FILE_VERSION, id, mode: "answer", source: "console", content: { key: record.key, generation: record.generation, answer } })}\n` };
}

/** A lease's fence as the store takes it, `{ key, value }`, or null for a lease that holds nothing now. */
function fenceOf(lease) {
	const value = typeof lease?.value === "function" ? lease.value() : null;
	return typeof lease?.key === "string" && typeof value === "string" && value !== "" ? { key: lease.key, value } : null;
}

/**
 * The holder's seam (start.mjs wires it; the supervisor asks it). `store` is `makeQuestionStore`'s, `seqs` `makeResidentInboxSeq`'s, `residentsDir`
 * `PI_RESIDENTS_DIR`; `onAsked(opened)` is called when a question opens or is asked again (the worker
 * arms its question sweep), with the ones that opened, `{ name, id, generation, cue, options, priority }`, for the operator's script (issue #1326).
 * Every method answers counts, `{ fenced: true }` where the lease was no longer held, or `{ failed: code }`.
 */
export function makeResidentQuestions({ store, seqs, residentsDir, forgeHosts = {}, closedSites = null, pictures = null, onAsked = () => {}, now = () => Date.now(), fs = nodeFs, log = () => {} } = {}) {
	if (!store || typeof seqs?.take !== "function" || typeof residentsDir !== "string" || residentsDir === "") throw new TypeError("makeResidentQuestions needs the question store, the inbox numbers and the residents directory");
	/** The answer files in a folder, id -> `{ seq, name }`, and the temporary names a crash left; none for a folder not made. */
	const listInbox = (dir) => {
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch (error) {
			if (error?.code === "ENOENT") return { files: new Map(), photos: [], leftovers: [] };
			throw error;
		}
		const files = new Map();
		const photos = [];
		const leftovers = [];
		for (const name of names) {
			const m = RESIDENT_ANSWER_FILE_RE.exec(name);
			if (m) files.set(m[2], { seq: Number(m[1]), name });
			else if (RESIDENT_ANSWER_PHOTO_RE.test(name)) photos.push(name);
			else if (name.startsWith(".") && name.endsWith(".tmp")) leftovers.push(name);
		}
		return { files, photos, leftovers };
	};
	/** The next sequence of the answers' folder (`residentInboxNextSeq` over `inbox.seq`). */
	const unused = new Map();
	const nextSeq = (name, paths, files, records) => residentInboxNextSeq(paths.inboxSeq, files, { seqs, name, kind: "answers", delivered: records.map((r) => r.answer?.delivered?.seq), unused, fs });
	/** The residents whose counter leftovers this process removed. */
	const counterSwept = new Set();
	/** Name -> `{ version, at }`: the resident's `v` before this process's last full delivery pass, and when it ran. */
	const passed = new Map();
	/**
	 * A counter's temporary name that a crash left between its write and its rename, removed at this process's first
	 * pass for each resident (the first pass after any such crash); one that cannot be removed is tried again next pass.
	 */
	const sweepCounterLeftovers = (paths, name) => {
		if (counterSwept.has(name)) return;
		let names;
		try {
			names = fs.readdirSync(paths.dir);
		} catch (error) {
			log("resident_answer_unremoved", { code: codeOf(error) });
			return;
		}
		let all = true;
		const leftoverRe = residentCounterLeftoverRe(paths.inboxSeq);
		for (const leftover of names) if (leftoverRe.test(leftover) && !removeQuietly(join(paths.dir, leftover))) all = false;
		if (all) counterSwept.add(name);
	};
	/** Write one answer's file (`writeResidentInboxFile`). */
	const writeAnswer = (paths, name, text) => writeResidentInboxFile(paths.inbox, name, text, { fs });
	const removeQuietly = (path) => {
		try {
			fs.rmSync(path, { force: true });
			return true;
		} catch (error) {
			log("resident_answer_unremoved", { code: codeOf(error) });
			return false;
		}
	};

	/** The answers in the `/inbox` of `name` and their photos, but those whose id is in `keep`, and what a stop left half written. Never a throw. */
	const clearInbox = (name, keep) => {
		try {
			const { inbox } = residentPaths(residentsDir, name);
			const { files, photos, leftovers } = listInbox(inbox);
			const over = (stem) => !keep.has(stem.slice(stem.indexOf("-") + 1));
			// The answer first, so that none is left that names a photo which is gone.
			for (const file of [...[...files.values()].map((f) => f.name).filter((file) => over(file.slice(0, -".json".length))), ...photos.filter((photo) => over(RESIDENT_ANSWER_PHOTO_RE.exec(photo)[1])), ...leftovers]) removeQuietly(join(inbox, file));
		} catch (error) {
			log("resident_inbox_unwritable", { name, code: codeOf(error) });
		}
	};

	/** Issue #1704, per resident: the asks whose pictures were copied and of which the store did not say that they stand. In memory: a restart leaves them to the sweep. */
	const unsure = new Map();

	return {
		/**
		 * The page's questions (`residentPageQuestions` of a judged page) to their records, `worker` the entry's. `{ opened,
		 * asked, withdrawn, closed, failed }`, or `{ fenced: true }` / `{ failed }`. `pages` is the entry's own limits and `secretValues` what its
		 * container was handed, for the pictures a question shows (issue #1704, resident-pictures.mjs): `waiting` counts the questions whose picture is
		 * still being written, which the next read asks.
		 */
		async sync({ name, lease, worker, questions = [], pages = null, secretValues = [] } = {}) {
			const fence = fenceOf(lease);
			if (fence === null) return { fenced: true };
			const listed = await store.onResident(name);
			if (!listed.ok) return { failed: listed.error ?? listed.refused ?? "question-store-error" };
			const wanted = new Map();
			for (const q of questions) {
				const id = residentQuestionId(name, q.key);
				if (id !== null) wanted.set(id, q);
			}
			const counts = { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0 };
			// The questions that left the page first, so the store's open cap never supersedes one for a new block.
			for (const record of listed.records) {
				if (wanted.has(record.id)) continue;
				const open = record.state === "open";
				const out = open ? await store.withdraw({ id: record.id, cause: "page", fence }) : await store.close({ id: record.id, cause: "page", fence });
				if (out.refused === "question-fenced") return { ...counts, fenced: true };
				if (out.ok) {
					counts[open ? "withdrawn" : "closed"]++;
					pictures?.drop(record.id);
				} else counts.failed++;
			}
			const doubted = unsure.get(name) ?? new Map();
			unsure.set(name, doubted);
			const left = [...doubted].filter(([, { id, digest }]) => wanted.get(id)?.digest !== digest);
			if (left.length > 0 && (await pictures?.recheck(left.map(([, ask]) => ask), (ids) => store.readMany(ids)))) for (const [ask] of left) doubted.delete(ask);
			let asked = false;
			/** The bytes of the pictures each question on the page keeps (issue #1704). */
			const room = new Map(listed.records.filter((record) => wanted.has(record.id)).map((record) => [record.id, askPictureBytes(record.request)]));
			const opened = [];
			for (const q of questions) {
				// Issue #1495: its request as a job's is stored (`storedPageRequest`): every text through the answer scrub and held to
				// its bound, each block with the kind its ref names on the item's forge, and a link or a block a secret stood in held back.
				const asks = q.request !== undefined ? storedPageRequest(q.request, residentRequestForge(q.item, forgeHosts)) : null;
				// Issue #1745: the sites that were closed to the runs of the item it is about, looked up once for each block.
				const id = residentQuestionId(name, q.key);
				const had = listed.records.find((record) => record.id === id && record.askedRunId === q.digest);
				// One more question after the hour's last would copy its pictures for nothing: it waits, as the one before it.
				if (counts.limited && had === undefined && askPictureCount(asks) > 0 && !listed.records.some((record) => record.id === id && record.state === "open")) {
					counts.limited++;
					continue;
				}
				// Issue #1704: its pictures before the question itself, so nobody reads one whose picture is still to come.
				const shown = asks === null || pictures === null ? { request: asks } : pictures.settle({ name, pages, id, digest: q.digest, request: asks, secretValues, standing: had !== undefined, taken: [...room].reduce((sum, [of, bytes]) => (of === id ? sum : sum + bytes), 0) });
				if (shown.changing) {
					counts.waiting = (counts.waiting ?? 0) + 1;
					continue;
				}
				const { request } = shown;
				const before = room.get(id) ?? 0;
				room.set(id, askPictureBytes(request));
				const sites = q.options !== "todo" || typeof q.item !== "string" || closedSites === null ? undefined : had !== undefined ? had.closedSites : await closedSites({ item: q.item.toLowerCase(), named: request?.egressHosts ?? [] }).catch(() => undefined);
				const out = await store.publish({ resident: name, key: q.key, cue: q.cue, options: q.options, ...(Array.isArray(q.choices) ? { choices: q.choices } : {}), text: q.question, ...(typeof q.item === "string" ? { item: q.item } : {}), ...(request !== null && Object.keys(request).length > 0 ? { request } : {}), ...(sites !== undefined ? { closedSites: sites } : {}), mode: "page", runId: q.digest, at: now(), worker }, { fence });
				if (out.refused === "question-fenced") return { ...counts, fenced: true };
				// Issue #1704: what this read copied for a question the store refused goes at once, or a page that names new keys on every read would leave
				// a set of pictures behind each minute. A copy that was there before it stays: a later release may have written the question it is of. And
				// where the store did not answer the question may stand, so its copy stays until a read whose page does not ask it any more looks (`recheck`).
				const copy = `${id}.${q.digest}`;
				if (out.ok) doubted.delete(copy);
				else if (out.refused && shown.copied) {
					if (pictures.forget(id, q.digest)) room.set(id, before);
				} else if (had === undefined && askPictureCount(request) > 0) doubted.set(copy, { id, digest: q.digest });
				if (out.refused === "question-rate") {
					// The resident opened as many questions as an hour takes (`QUESTION_RESIDENT_OPENS_MAX`): this block waits for a
					// later read, once the window lets it. The pass goes on: a later block that rewords an open question (or keeps
					// one) is not an open and is never held back behind one, so a person never answers words the page dropped.
					counts.limited = (counts.limited ?? 0) + 1;
					continue;
				}
				if (out.ok && out.role !== "unchanged") pictures?.drop(id, q.digest);
				if (!out.ok) {
					counts.failed++;
					log("resident_question_unpublished", { name, code: out.error ?? out.refused ?? "unknown" });
				} else if (out.role === "opened" || out.role === "reopened") {
					counts.opened++;
					asked = true;
					// Issue #1743: a step that names a file and holds nothing to do still asks, and whoever writes the automation reads why it can't be done from there.
					for (const [i, step] of (request?.todo?.steps ?? []).entries()) {
						const points = requestStepPoints(step);
						if (points !== null) log("resident_todo_points", { name, key: q.key, step: i + 1, names: points.kind });
					}
					opened.push({ name, id: out.record.id, generation: out.record.generation, cue: q.cue, options: q.options, priority: request?.priority ?? null, ...todoPlaceOf(request) });
				} else if (out.role === "re-asked") {
					counts.asked++;
					asked = true;
				}
			}
			if (counts.limited) log("resident_questions_limited", { name, waiting: counts.limited });
			if (asked) {
				try {
					onAsked(opened);
				} catch {
					// arming the sweep never decides anything here
				}
			}
			return counts;
		},

		/**
		 * Each answered record of `name` into its `/inbox`, then claimed behind the lease. `held()` is asked before each file
		 * is written, so a holder whose lease lapsed writes none. `{ delivered, removed, failed }`, or `{ fenced: true }` /
		 * `{ failed }`. The records are read only where the resident's `v` moved since this process's last full pass, that
		 * pass is `RESIDENT_ANSWERS_FULL_PASS_MS` old, or `force` (right before a start); else nothing is read but `v`.
		 */
		async deliver({ name, lease, held = () => true, force = false } = {}) {
			const fence = fenceOf(lease);
			if (fence === null || !held()) return { fenced: true };
			const stamp = typeof store.residentVersion === "function" ? await store.residentVersion(name) : { refused: "unavailable" };
			const last = passed.get(name);
			const at = now();
			if (!force && stamp.ok && last !== undefined && last.version === stamp.version && at >= last.at && at - last.at < RESIDENT_ANSWERS_FULL_PASS_MS) return { delivered: 0, removed: 0, failed: 0 };
			const listed = await store.onResident(name);
			if (!listed.ok) return { failed: listed.error ?? listed.refused ?? "question-store-error" };
			let paths;
			let inbox;
			try {
				paths = residentPaths(residentsDir, name);
				fs.mkdirSync(paths.inbox, { recursive: true, mode: 0o700 });
				inbox = listInbox(paths.inbox);
			} catch (error) {
				log("resident_inbox_unwritable", { name, code: codeOf(error) });
				return { failed: codeOf(error) };
			}
			for (const leftover of inbox.leftovers) removeQuietly(join(paths.inbox, leftover));
			sweepCounterLeftovers(paths, name);
			const counts = { delivered: 0, removed: 0, failed: 0 };
			// The files this pass keeps: each answered or delivered record's, by its id in this life at its generation. Every
			// other file goes below: a closed, withdrawn, expired or asked-again question's, and one an earlier life left.
			const keep = new Set(listed.records.filter((r) => r.state === "answered" || r.state === "claimed").map((r) => residentAnswerId(r.id, r.firstAskedAt, r.generation)).filter((id) => id !== null));
			// In the order the answers were given, so the files' numbers follow the person's answers.
			const answered = listed.records.filter((r) => r.state === "answered").sort((a, b) => (a.answer?.at ?? 0) - (b.answer?.at ?? 0) || (a.id < b.id ? -1 : 1));
			for (const record of answered) {
				const file = residentAnswerFile(record);
				if (file === null) {
					counts.failed++;
					log("resident_answer_unwritable", { name, code: "answer-invalid" });
					continue;
				}
				let seq = inbox.files.get(file.id)?.seq;
				if (seq === undefined) {
					if (!held()) return { ...counts, fenced: true };
					// Issue #1653: its photo as it is kept now. One that is gone is said as gone; where the store does not say, the report waits.
					const named = record.answer?.report?.photo;
					const kept = named === undefined ? { ok: true, photo: null } : await store.photo(record.id);
					if (!kept.ok) {
						counts.failed++;
						log("resident_answer_unwritable", { name, code: "photo-unread" });
						continue;
					}
					const photo = kept.photo?.digest === named ? kept.photo : null;
					try {
						seq = await nextSeq(name, paths, inbox.files, listed.records);
						// Valkey was asked in between: a lease that lapsed meanwhile writes no file, and costs a number no one sees.
						if (!held()) return { ...counts, fenced: true };
						const fileName = residentAnswerFileName(seq, file.id);
						// The photo first, so that no answer ever names a file that is not there.
						const photoName = photo === null ? null : residentAnswerPhotoName(seq, file.id, photo.type);
						if (photoName !== null) writeAnswer(paths, photoName, photo.bytes);
						writeAnswer(paths, fileName, photoName === null ? file.text : residentAnswerFile(record, { photo: `${INBOX_IN_CONTAINER}/${photoName}` }).text);
						unused.delete(name);
						inbox.files.set(file.id, { seq, name: fileName });
					} catch (error) {
						counts.failed++;
						log("resident_answer_unwritable", { name, code: codeOf(error) });
						continue;
					}
				}
				const out = await store.deliver({ id: record.id, generation: record.generation, seq, fence });
				if (out.refused === "question-fenced") {
					// The lease lapsed between the check and the claim (a stalled worker, say): the file stays, since the resident
					// may have read it already. The next holder on this host finds it by its id and only claims it, as after a
					// crash, so the answer never reaches the resident twice under two numbers.
					return { ...counts, fenced: true };
				}
				if (out.ok) counts.delivered++;
				else if (out.error) counts.failed++;
				else keep.delete(file.id); // the record moved since it was read (asked again, closed): its file answers nothing now
			}
			// A record this build could not read, or one past the read's bound, may own a file: nothing is removed on such a pass.
			if (listed.unreadable === 0 && listed.complete !== false) {
				for (const [id, f] of inbox.files) {
					if (!keep.has(id) && removeQuietly(join(paths.inbox, f.name))) {
						inbox.files.delete(id);
						counts.removed++;
					}
				}
				// A photo goes with its answer, after it; one whose answer was never written (a stop between the two) goes too.
				const stems = new Set([...inbox.files.values()].map((f) => f.name.slice(0, -".json".length)));
				for (const photo of inbox.photos) if (!stems.has(RESIDENT_ANSWER_PHOTO_RE.exec(photo)[1])) removeQuietly(join(paths.inbox, photo));
			}
			if (counts.delivered > 0) log("resident_answers_delivered", { name, count: counts.delivered });
			// The `v` read BEFORE this pass: its own deliveries raised it, so the next tick reads once more and then rests, and
			// an answer bound while this pass ran is never taken for one it saw.
			if (stamp.ok && counts.failed === 0) passed.set(name, { version: stamp.version, at });
			else passed.delete(name);
			return counts;
		},

		/**
		 * `name`'s open and answered records, withdrawn with cause `policy`: its entry stopped asking, or went. No pass of `deliver` follows for it, so
		 * the files in its `/inbox` whose question is over go here (issue #1653), photos too. One already delivered stays with its question: the entry may ask again.
		 *
		 * `gone`, the automation itself was removed: a delivered question is closed as well, as when its block leaves the page, and its files go with it. So one that is
		 * put back asks it again, where a report that was given and never read would otherwise be missed by everybody. What could not be ended keeps its files.
		 */
		async withdrawAll({ name, lease, gone = false } = {}) {
			const fence = fenceOf(lease);
			if (fence === null) return { fenced: true };
			const listed = await store.onResident(name);
			if (!listed.ok) return { failed: listed.error ?? listed.refused ?? "question-store-error" };
			const counts = { withdrawn: 0, failed: 0 };
			const keep = new Set(listed.records.filter((r) => r.state === "answered" || r.state === "claimed").map((r) => residentAnswerId(r.id, r.firstAskedAt, r.generation)));
			for (const record of listed.records) {
				const delivered = record.state === "claimed";
				if (record.state !== "open" && record.state !== "answered" && !(gone && delivered)) continue;
				const out = delivered ? await store.close({ id: record.id, cause: "page", fence }) : await store.withdraw({ id: record.id, cause: "policy", fence });
				if (out.refused === "question-fenced") return { ...counts, fenced: true };
				// Issue #1462: a To do a person holds was ordered all the same: it goes once its day came, as a job's does.
				if (out.refused === "question-held") counts.held = (counts.held ?? 0) + 1;
				else if (out.ok) {
					if (delivered) counts.closed = (counts.closed ?? 0) + 1;
					else counts.withdrawn++;
					keep.delete(residentAnswerId(record.id, record.firstAskedAt, record.generation));
					pictures?.drop(record.id);
				} else counts.failed++;
			}
			if (listed.unreadable === 0 && listed.complete !== false) clearInbox(name, keep);
			if (gone) passed.delete(name);
			return counts;
		},
	};
}
