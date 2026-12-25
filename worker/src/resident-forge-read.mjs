/**
 * An item's text its worker reads for a resident (issue #1263, `REQ-RESIDENT-FORGE-READ`,
 * `DES-RESIDENT-FORGE-READ-ON-THE-HOST`, `INT-RESIDENT-RUNTIME-CONTRACT` "Its item reads", `INT-STEER-INBOX-CONTRACT` "A
 * resident's items"). A resident whose entry says `forgeRead: true` holds no forge token: it asks its worker through its
 * outbox (`/pages/outbox.json`, an entry `{ "id", "read": { "repo", "type", "number" } }`, the target a line of its feed
 * copy names), and its worker reads the item with its own forge credential and writes it read-only into
 * `/inbox/items/<id>.json`. The outbox's one reader (resident-message-flow.mjs) hands every `read` entry here; nothing
 * else reads the outbox, and nothing else writes `inbox/items`.
 *
 * THE BOUNDS, judged in this order, every free one before anything that spends (`CONST-BUDGET-BEFORE-TOKENS`):
 *   1. the shape: `read` is exactly `{ repo, type, number }`, `repo` as `reads.repos` spells it (`github:acme/api`),
 *      `type` `issue` or `pull_request`, `number` a whole number from 1, the shape a feed line's `target` has
 *      (lifecycle-feed.mjs): else `outbox-invalid`;
 *   2. the entry as this worker's triggers file reads it now says `forgeRead: true`: else `not-declared`;
 *   3. its `reads.repos` names the repository: else `not-in-reads`;
 *   4. a line of its OWN feed copy (`<residentsDir>/<name>/feed/YYYY-MM-DD.jsonl`) from the last 7 days names that exact
 *      target: the day files read newest first, each from its end, at most 2 MiB in all, each opened without following a
 *      link (`O_NOFOLLOW`), a feed folder that is a link read as none, and every line rebuilt through the feed's own rule
 *      (`lifecycleLineOf`): else `not-in-feed`. Another resident's copy is never read, and the host's feed is not;
 *   5. the same item read for it in the last 10 minutes is answered from that read's file, under the new id, marked
 *      `reused`, counted toward nothing;
 *   6. this worker holds a sign-in for the repository's forge, or a re-resolve its transient failure left: else
 *      `forge-unconfigured`;
 *   7. one read in flight per resident and at most 4 waiting: past that the entry is left in the outbox, untaken and
 *      uncounted, and taken on a later read of it;
 *   8. the hour: 30 reads a UTC hour per resident (`resident:reads:<name>:<hour>`, the store's `takeRead`), the refusals
 *      of 1 to 4 and 6 counted among them, as a message's refusals count toward its sender's hour: else `rate`.
 * A refusal is settled at once, its file written first; past the hour, one audit row says so for the rest of it.
 *
 * THE READ, outside the supervisor's 5-second tick (which never waits on a forge): one at a time per resident, each with
 * a 10-second deadline, one fetch and one answer, never retried in a loop. At the deadline the read is answered
 * `unreadable` and the queue moves on, whatever is still running; the forge's own HTTP requests carry the read's
 * signal and are aborted with it, while the worker's sign-in (`ensureAuth`) and a GitHub App's mint run outside it. The forge seam
 * (`makeResidentForgeReader`) takes the worker's own credential: a GitHub App token minted for that one repository with
 * `{ issues: "read", pull_requests: "read", metadata: "read" }`, the other forges' configured token as it is (`OQ-062`:
 * they cannot be narrowed). No token reaches the container, its environment or its mounts. A 404 answers `not-found`; any
 * other failure or the deadline `unreadable`; a forge with no credential `forge-unconfigured`.
 *
 * THE FILE, `/inbox/items/<id>.json` (host `<residentsDir>/<name>/inbox/items/`), 0444 by a rename, as
 * `residentItemFileOf` writes it: `{"v":1,"id","kind":"item","item":{"repo","type","number"},"at","state":"read",
 * "title","itemState","body","comments":[{"author","at","body","on"?:{"file","line"}}],"commentsLeftOut","cut","framed"}` (`itemState` the
 * forge's `open`, `closed` or `merged`, or null where it says none; `on` for a comment on code alone, since issue #1383; `commentsLeftOut` how many older comments are not
 * there, null where the forge left some out without saying how many; a reuse's copy adds `"reused":true`), or
 * `{"v":1,"id","kind":"item","item"|null,"at","state":"refused","reason"}`. The
 * text is scrubbed of control and invisible characters as a steer message is (`scrubSteerText`), cleaned of the
 * resident's own secret values (`makeRedactor`, as its pages are), then held to its caps: a title of 256 characters, a
 * body of 16 KiB, the newest 20 comments of 4 KiB each, 64 KiB in all (older comments dropped first), `cut` true where
 * anything was. `framed` is the worker's frame of it (`frameResidentItem`): a reader hands a model `framed`, never the
 * fields. The folder keeps a day of files and its newest 50; the questions pass never touches it (a subfolder).
 *
 * AUDIT: `item-read` and `item-read-refused`, each with `item` (`<repo>#<n>` for an issue, `<repo>!<n>` for a pull
 * request, where the repository fits the field's shape) and a closed `reason`. No item text in Valkey, in a log line or
 * in the audit: Valkey holds the hour's count and the entry's settlement, a log line a name and a closed code.
 *
 * Never throws for the store, the disk or the forge: a pass that fails is logged with a closed code.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { FORGE_KINDS } from "./forges.mjs";
import { lifecycleLineOf } from "./lifecycle-feed.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { RESIDENT_OUTBOX_ID_RE } from "./resident-messages.mjs";
import { writeResidentInboxFile } from "./resident-questions.mjs";
import { residentPaths } from "./residents.mjs";
import { frameResidentItem } from "./steer-framing.mjs";
import { scrubSteerText } from "./steer-inbox.mjs";

const DAY_MS = 86_400_000;
/** The item file's own version. */
export const RESIDENT_ITEM_FILE_VERSION = 1;
/** How far back a feed line may name the item, and how much of the feed copy one check reads at most. */
export const RESIDENT_READ_FEED_DAYS = 7;
export const RESIDENT_READ_FEED_BYTES_MAX = 2 * 1024 * 1024;
/** How long an item's file answers a new ask for the same item, counted toward nothing. */
export const RESIDENT_READ_REUSE_MS = 10 * 60_000;
/** One read's deadline, and how many may wait behind the one in flight, per resident. */
export const RESIDENT_READ_DEADLINE_MS = 10_000;
export const RESIDENT_READ_WAITING_MAX = 4;
/** The caps: a title in characters, the rest in UTF-8 bytes. */
export const RESIDENT_ITEM_TITLE_MAX = 256;
export const RESIDENT_ITEM_BODY_MAX_BYTES = 16 * 1024;
export const RESIDENT_ITEM_COMMENTS_MAX = 20;
export const RESIDENT_ITEM_COMMENT_MAX_BYTES = 4 * 1024;
export const RESIDENT_ITEM_AUTHOR_MAX = 128;
export const RESIDENT_ITEM_TOTAL_MAX_BYTES = 64 * 1024;
/** What the items folder keeps: a day of files, and at most its newest 50. */
export const RESIDENT_ITEMS_KEPT = 50;
export const RESIDENT_ITEMS_KEPT_MS = DAY_MS;
/** The most bytes an item file read back for a reuse may hold: the caps twice over (the fields and the frame), with room. */
const ITEM_FILE_READ_MAX = 512 * 1024;
/** The words an item read is refused with, in the order they are judged. */
export const RESIDENT_READ_REFUSALS = Object.freeze(["outbox-invalid", "not-declared", "not-in-reads", "not-in-feed", "forge-unconfigured", "rate", "not-found", "unreadable"]);
/** The GitHub App permissions a read's token is minted with, for the one repository: reads of issues and pull requests. */
export const RESIDENT_READ_GITHUB_PERMISSIONS = Object.freeze({ issues: "read", pull_requests: "read", metadata: "read" });

const TYPES = Object.freeze(["issue", "pull_request"]);
/** A repository path as a feed line holds it (lifecycle-feed.mjs `REPO_RE`, residents.mjs `REPO_PATH`). */
const REPO_PATH = /^[^\s"\\\x00-\x1f\x7f][^"\\\x00-\x1f\x7f]{0,511}$/;
/** The audit field's shape (resident-records.mjs `ITEM`). */
const ITEM_REF = /^[a-z]{2,16}:[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+[#!][1-9][0-9]{0,9}$/;
const NUMBER_MAX = 9_999_999_999;
const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const ITEM_FILE_RE = /^([a-z0-9_-]{1,40})\.json$/;
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** A lease's fence as the store takes it, `{ key, value }`, or null for a lease that holds nothing now (the flow's rule). */
const fenceOf = (lease) => {
	const value = typeof lease?.value === "function" ? lease.value() : null;
	return typeof lease?.key === "string" && typeof value === "string" && value !== "" ? { key: lease.key, value } : null;
};
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/** An outbox entry's `read` as a target, `{ repo, type, number }`, or null for anything that is not one. */
export function residentReadTarget(read) {
	if (!isPlain(read) || Object.keys(read).sort().join(",") !== "number,repo,type") return null;
	const { repo, type, number } = read;
	const colon = typeof repo === "string" ? repo.indexOf(":") : -1;
	if (colon <= 0 || !FORGE_KINDS.includes(repo.slice(0, colon)) || !REPO_PATH.test(repo.slice(colon + 1)) || !repo.slice(colon + 1).includes("/")) return null;
	if (!TYPES.includes(type) || !Number.isSafeInteger(number) || number < 1 || number > NUMBER_MAX) return null;
	return { repo, type, number };
}

/** A target as the audit row's `item` names it, `<repo>#<n>` or `<repo>!<n>` for a pull request, or undefined where it cannot. */
export function residentItemRef(target) {
	if (!target) return undefined;
	const ref = `${target.repo}${target.type === "pull_request" ? "!" : "#"}${target.number}`;
	return ITEM_REF.test(ref) ? ref : undefined;
}

const sameTarget = (a, b) => isPlain(a) && isPlain(b) && a.repo === b.repo && a.type === b.type && a.number === b.number;

/**
 * Whether a line of `name`'s own feed copy from the last `days` names `target` exactly (bound 4): its day files from the
 * newest, each read from its end, at most `maxBytes` in all, none opened through a link, each line rebuilt through the
 * feed's rule and its `ts` within the window. False where the folder is not there, is a link, or cannot be read.
 */
export function residentFeedNames(residentsDir, name, target, { now = Date.now(), fs = nodeFs, maxBytes = RESIDENT_READ_FEED_BYTES_MAX, days = RESIDENT_READ_FEED_DAYS } = {}) {
	if (!target) return false;
	let feed;
	let names;
	try {
		feed = residentPaths(residentsDir, name).feed;
		if (!fs.lstatSync(feed).isDirectory()) return false;
		names = fs.readdirSync(feed);
	} catch {
		return false;
	}
	const since = now - days * DAY_MS;
	const firstDay = new Date(since).toISOString().slice(0, 10);
	const files = names.filter((file) => DAY_FILE_RE.test(file) && file.slice(0, 10) >= firstDay).sort().reverse();
	let budget = maxBytes;
	for (const file of files) {
		if (budget <= 0) break;
		let fd;
		try {
			fd = fs.openSync(join(feed, file), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
		} catch {
			continue; // a link (ELOOP) is never followed; a file gone meanwhile names nothing
		}
		let text = "";
		try {
			const st = fs.fstatSync(fd);
			if (!st.isFile()) continue;
			const length = Math.min(st.size, budget);
			budget -= length;
			const buffer = Buffer.alloc(length);
			fs.readSync(fd, buffer, 0, length, st.size - length);
			text = buffer.toString("utf8");
			// A read that starts inside a line drops that part.
			if (length < st.size) text = text.slice(text.indexOf("\n") + 1);
		} catch {
			continue;
		} finally {
			fs.closeSync(fd);
		}
		const lines = text.split("\n");
		for (let i = lines.length - 1; i >= 0; i--) {
			if (lines[i] === "") continue;
			let value;
			try {
				value = JSON.parse(lines[i]);
			} catch {
				continue;
			}
			const line = lifecycleLineOf(value);
			const ts = typeof line?.ts === "string" ? Date.parse(line.ts) : NaN;
			// A diagnostic copy must never extend the window of a resident grant.
			if (line !== null && line.event !== "receipt" && Number.isFinite(ts) && ts >= since && sameTarget(line.target, target)) return true;
		}
	}
	return false;
}

/** How long a feed judgement is kept while the feed copy's files are unchanged. */
export const RESIDENT_READ_FEED_CACHE_MS = 60_000;

/**
 * What a feed judgement depends on, cheaply: the day files of the window, each with its size and time, and the window's
 * first day. Null where the folder is not there, is a link, or cannot be listed (never cached then).
 */
export function residentFeedSignature(residentsDir, name, { now = Date.now(), fs = nodeFs, days = RESIDENT_READ_FEED_DAYS } = {}) {
	try {
		const feed = residentPaths(residentsDir, name).feed;
		if (!fs.lstatSync(feed).isDirectory()) return null;
		const firstDay = new Date(now - days * DAY_MS).toISOString().slice(0, 10);
		const parts = [firstDay];
		for (const file of fs.readdirSync(feed).filter((f) => DAY_FILE_RE.test(f) && f.slice(0, 10) >= firstDay).sort()) {
			try {
				const st = fs.lstatSync(join(feed, file));
				parts.push(`${file}:${st.isFile() ? "f" : "x"}:${st.size}:${st.mtimeMs}`);
			} catch {
				parts.push(`${file}:gone`);
			}
		}
		return parts.join("|");
	} catch {
		return null;
	}
}

/** `text` cut to at most `max` UTF-8 bytes on a code point's boundary: `{ text, cut }`. */
function cutBytes(text, max) {
	if (Buffer.byteLength(text, "utf8") <= max) return { text, cut: false };
	let bytes = 0;
	let out = "";
	for (const ch of text) {
		const n = Buffer.byteLength(ch, "utf8");
		if (bytes + n > max) break;
		bytes += n;
		out += ch;
	}
	return { text: out, cut: true };
}

/** `text` cut to at most `max` characters (code points): `{ text, cut }`. */
function cutChars(text, max) {
	const chars = Array.from(text);
	return chars.length <= max ? { text, cut: false } : { text: chars.slice(0, max).join(""), cut: true };
}

/**
 * What a forge answered, as the file holds it: every text made well formed, scrubbed (`scrubSteerText`), cleaned of the
 * secret values (`redact`), then held to the caps, a title and an author on one line. `{ title, itemState, body,
 * comments, cut }`, or null for an answer that is not one.
 */
export function residentItemFields(got, { redact = (t) => t } = {}) {
	if (!isPlain(got) || typeof got.title !== "string" || typeof got.body !== "string" || !Array.isArray(got.comments)) return null;
	const clean = (raw) => redact(scrubSteerText(String(raw).toWellFormed()));
	const oneLine = (raw) => clean(raw).replace(/\n+/g, " ").trim();
	let cut = false;
	const title = cutChars(oneLine(got.title), RESIDENT_ITEM_TITLE_MAX);
	const body = cutBytes(clean(got.body), RESIDENT_ITEM_BODY_MAX_BYTES);
	cut = title.cut || body.cut;
	const newest = got.comments.slice(-RESIDENT_ITEM_COMMENTS_MAX).filter(isPlain);
	// How many older comments are not here: what the forge said it left out (`older`: a count, or null where it left some
	// out without saying how many), plus any past the newest 20 and any the 64 KiB drops below.
	const forgeOlder = got.older === null ? null : Number.isSafeInteger(got.older) && got.older >= 0 ? got.older : 0;
	let dropped = Math.max(0, got.comments.length - RESIDENT_ITEM_COMMENTS_MAX);
	let comments = newest.map((c) => {
		const author = cutChars(oneLine(typeof c.author === "string" ? c.author : ""), RESIDENT_ITEM_AUTHOR_MAX);
		const text = cutBytes(clean(typeof c.body === "string" ? c.body : ""), RESIDENT_ITEM_COMMENT_MAX_BYTES);
		if (author.cut || text.cut) cut = true;
		// Issue #1383: a comment on code says where it stands. A file's name is its repository's, so it is held as a name is.
		const file = typeof c.on?.file === "string" ? cutChars(oneLine(c.on.file), RESIDENT_ITEM_TITLE_MAX) : null;
		if (file?.cut) cut = true;
		return { author: author.text, at: typeof c.at === "string" && Number.isFinite(Date.parse(c.at)) ? new Date(Date.parse(c.at)).toISOString() : null, body: text.text, ...(file !== null && file.text !== "" ? { on: { file: file.text, line: Number.isSafeInteger(c.on.line) && c.on.line > 0 ? c.on.line : null } } : {}) };
	});
	// 64 KiB in all: the oldest comments go first, so what is kept is the newest.
	const size = (c) => Buffer.byteLength(c.author, "utf8") + Buffer.byteLength(c.body, "utf8") + Buffer.byteLength(c.on?.file ?? "", "utf8");
	let total = Buffer.byteLength(title.text, "utf8") + Buffer.byteLength(body.text, "utf8") + comments.reduce((n, c) => n + size(c), 0);
	while (total > RESIDENT_ITEM_TOTAL_MAX_BYTES && comments.length > 0) {
		total -= size(comments[0]);
		comments = comments.slice(1);
		dropped += 1;
	}
	const commentsLeftOut = forgeOlder === null ? null : forgeOlder + dropped;
	if (commentsLeftOut !== 0) cut = true;
	const itemState = typeof got.state === "string" && /^[a-z]{1,16}$/.test(got.state) ? got.state : null;
	return { title: title.text, itemState, body: body.text, comments, commentsLeftOut, cut };
}

/** An item's file as its text: a read's (`fields` from `residentItemFields`) or a refusal's (`reason`); null where it cannot be framed. */
export function residentItemFileOf({ id, target, at, fields = null, reason = null }) {
	const head = { v: RESIDENT_ITEM_FILE_VERSION, id, kind: "item", item: target ? { repo: target.repo, type: target.type, number: target.number } : null, at: new Date(at).toISOString() };
	if (fields === null) return `${JSON.stringify({ ...head, state: "refused", reason })}\n`;
	const left = fields.commentsLeftOut === null ? null : Number.isSafeInteger(fields.commentsLeftOut) ? fields.commentsLeftOut : 0;
	const framed = frameResidentItem({ repo: target.repo, type: target.type, number: target.number, at: head.at, title: fields.title, state: fields.itemState, body: fields.body, comments: fields.comments, cut: fields.cut, commentsLeftOut: left });
	if (framed === null) return null;
	return `${JSON.stringify({ ...head, state: "read", title: fields.title, itemState: fields.itemState, body: fields.body, comments: fields.comments, commentsLeftOut: left, cut: fields.cut, framed })}\n`;
}

/** How many of a resident's item files its page reads (issue #1359), newest first. */
export const RESIDENT_ITEMS_SHOWN = 12;

/**
 * Issue #1359: the items its worker read for it, as its own machine keeps them (`<residentsDir>/<name>/inbox/items/`), for
 * an operator's page there: `{ items }`, newest first by `at`, at most `limit`, each `{ id, item, at, cut, title, body,
 * comments, commentsLeftOut }` (the item's own words as the file holds them, scrubbed and cut by its worker; a page quotes
 * them, never the frame written for its model), a read file alone (a refusal has no text); `{ absent: true }` where the folder is not
 * there. A folder that is a link reads as none and a file is opened without following one, as the feed is. Throws on
 * any other failure of the folder, for the caller's `unreadable`.
 */
export function readResidentItemFiles(residentsDir, name, { fs = nodeFs, limit = RESIDENT_ITEMS_SHOWN } = {}) {
	const dir = residentPaths(residentsDir, name).items;
	let st;
	try {
		st = fs.lstatSync(dir);
	} catch (error) {
		if (error?.code === "ENOENT") return { absent: true };
		throw error;
	}
	if (!st.isDirectory()) return { absent: true };
	const items = [];
	for (const file of fs.readdirSync(dir)) {
		if (!ITEM_FILE_RE.test(file)) continue;
		let fd;
		try {
			// O_NONBLOCK: a FIFO named as an item file would hold a blocking open, and the console's page with it, for ever;
			// it opens at once instead, and the fstat below leaves out what is not a regular file (resident-pages.mjs's rule).
			fd = fs.openSync(join(dir, file), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch {
			continue;
		}
		try {
			const fst = fs.fstatSync(fd);
			if (!fst.isFile() || fst.size > ITEM_FILE_READ_MAX) continue;
			const doc = JSON.parse(fs.readFileSync(fd, "utf8"));
			if (!isPlain(doc) || doc.v !== RESIDENT_ITEM_FILE_VERSION || doc.kind !== "item" || doc.state !== "read" || typeof doc.title !== "string" || typeof doc.body !== "string" || !Array.isArray(doc.comments) || !isPlain(doc.item) || typeof doc.at !== "string" || !Number.isFinite(Date.parse(doc.at))) continue;
			const comments = doc.comments.filter((c) => isPlain(c) && typeof c.body === "string").map((c) => ({ author: typeof c.author === "string" ? c.author : null, at: typeof c.at === "string" ? c.at : null, body: c.body, ...(isPlain(c.on) && typeof c.on.file === "string" ? { on: { file: c.on.file, line: Number.isSafeInteger(c.on.line) ? c.on.line : null } } : {}) }));
			items.push({ id: doc.id, item: { repo: doc.item.repo, type: doc.item.type, number: doc.item.number }, at: doc.at, cut: doc.cut === true, title: doc.title, body: doc.body, comments, commentsLeftOut: Number.isSafeInteger(doc.commentsLeftOut) ? doc.commentsLeftOut : null });
		} catch {
			// A file being written, or not one of the worker's: not an item it read.
		} finally {
			fs.closeSync(fd);
		}
	}
	return { items: items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit) };
}

/**
 * The forge seam start.mjs wires (`{ configured, read }`): `configured(kind)` whether this worker has that forge at all
 * (free, bound 6), and `read({ repo, type, number, signal })` the item and its newest comments with this worker's own
 * credential, `{ title, body, state, comments, older }` (`older` the count of older comments left out, null where some
 * were and the forge did not say how many). `ensureAuth(kind)` is the worker's (null where the forge has none);
 * `hostFor(kind, { signal })` a host of that forge whose every request carries `signal`. A GitHub token is minted for the
 * one repository with `RESIDENT_READ_GITHUB_PERMISSIONS`; another forge's is its configured token. Throws with the forge's
 * `status` on its failure, `unconfigured: true` where there is no credential.
 */
export function makeResidentForgeReader({ ensureAuth, hostFor, configured = () => false } = {}) {
	if (typeof ensureAuth !== "function" || typeof hostFor !== "function") throw new TypeError("makeResidentForgeReader needs the worker's auth and its forge hosts");
	return {
		configured: (kind) => FORGE_KINDS.includes(kind) && configured(kind) === true,
		async read({ repo, type, number, signal } = {}) {
			const colon = repo.indexOf(":");
			const kind = repo.slice(0, colon);
			const path = repo.slice(colon + 1);
			const auth = await ensureAuth(kind);
			if (!auth) throw Object.assign(new Error("this worker holds no credential for that forge"), { unconfigured: true });
			const token = await auth.mintToken(kind === "github" ? { kind, repo: path, permissions: { ...RESIDENT_READ_GITHUB_PERMISSIONS } } : { kind, repo: path });
			const host = hostFor(kind, { signal });
			if (typeof host?.readItem !== "function" || typeof host?.readComments !== "function") throw Object.assign(new Error("this worker has no host for that forge"), { unconfigured: true });
			// Each host names a repository its own way: GitLab by its path (encoded once), Azure DevOps by project and name.
			const segments = path.split("/");
			const ref = kind === "gitlab" ? { repo: path, byPath: true } : kind === "azure" ? { repo: path, azure: { project: segments[0], repository: segments.slice(1).join("/") } } : path;
			const target = { type, number };
			const item = await host.readItem(ref, target, token);
			// The newest comments, and how many older ones the forge left out (a count, or null where it did not say).
			const { comments, older } = await host.readComments(ref, target, token);
			// Who closed it and when, for a council whose settle a person's close overrules (issue #1241): a resident's file leaves both out.
			return { title: item?.title, body: item?.body, state: item?.state ?? null, comments, older, ...(item?.closedAt ? { closedAt: item.closedAt, closedBy: item.closedBy ?? null } : {}) };
		},
	};
}

/**
 * The reads runtime (start.mjs wires it into the outbox's reader). `store` the message store (`takeRead`, `settleRead`),
 * `residentsDir`, `audit` (`makeResidentAudit`'s), `host` this worker's name, `forge` `makeResidentForgeReader`'s; `now`,
 * `fs`, `timers` (`setTimeout`, `clearTimeout`), `deadlineMs` and `log` seams.
 *
 *   take({ name, id, read, entry, lease, held, secretValues, settled })  one outbox `read` entry, behind `lease`: `{ answered:
 *     "read" | "refused" }` (settled now), `{ pending: true }` (taken: its forge read waits or runs), `{ busy: true }` (not
 *     taken: the next read of the outbox asks again), `{ settled: true }`, `{ fenced: true }` or `{ failed: code }`.
 *     `settled()` is called once a taken read has its answer, so the outbox is read again and answered.
 *   pending(name)  the ids taken and not yet answered.
 *   forget(name)   what waits for `name` dropped, and the read in flight aborted: a new holder takes them again.
 */
export function makeResidentForgeRead({ store, residentsDir, audit, host, forge, now = () => Date.now(), fs = nodeFs, timers = { setTimeout, clearTimeout }, deadlineMs = RESIDENT_READ_DEADLINE_MS, log = () => {} } = {}) {
	if (!store || typeof store.takeRead !== "function" || typeof residentsDir !== "string" || residentsDir === "" || typeof audit?.append !== "function" || typeof host !== "string" || typeof forge?.read !== "function" || typeof forge?.configured !== "function") throw new TypeError("makeResidentForgeRead needs the message store, the residents directory, the audit, the host and the forge seam");
	/** Name -> `{ active, waiting: [job], ids: Set, controller, generation }`. */
	const queues = new Map();
	/** Name -> item key -> `{ id, at }`: the reads this process wrote a file for, for the ten minutes' reuse. */
	const recent = new Map();
	/** Name -> the UTC hour whose one summary row was written for refusals past the hour. */
	const overSaid = new Map();
	/** Name -> `{ sig, at, hits }`: its feed copy's judgements while its day files are unchanged (`feedNames`). */
	const feedCache = new Map();

	const queueOf = (name) => {
		let q = queues.get(name);
		if (!q) {
			q = { active: false, waiting: [], ids: new Set(), controller: null, generation: 0 };
			queues.set(name, q);
		}
		return q;
	};
	const row = (fields) => {
		try {
			audit.append({ by: host, ...fields });
		} catch (error) {
			log("resident_audit_unwritable", { name: fields.name, event: fields.event, code: codeOf(error) });
		}
	};
	const refusedRow = (name, target, reason, over) => {
		if (!over) return row({ event: "item-read-refused", name, reason, item: residentItemRef(target) });
		const hour = new Date(now()).toISOString().slice(0, 13);
		if (overSaid.get(name) === hour) return;
		overSaid.set(name, hour);
		row({ event: "item-read-refused", name, reason: "rate" });
	};
	/** Write one file into the items folder, then keep the folder to a day and its newest 50. True when written. */
	const writeItem = (name, id, text) => {
		let paths;
		try {
			paths = residentPaths(residentsDir, name);
			fs.mkdirSync(paths.items, { recursive: true, mode: 0o700 });
			writeResidentInboxFile(paths.items, `${id}.json`, text, { fs });
		} catch (error) {
			log("resident_item_unwritable", { name, code: codeOf(error) });
			return false;
		}
		prune(paths.items, `${id}.json`);
		return true;
	};
	const prune = (dir, keep) => {
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch {
			return;
		}
		const files = [];
		for (const file of names) {
			if (file === keep) continue;
			const leftover = file.startsWith(".") && file.endsWith(".tmp");
			if (!leftover && !ITEM_FILE_RE.test(file)) continue;
			try {
				const st = fs.lstatSync(join(dir, file));
				if (leftover || !st.isFile() || now() - st.mtimeMs > RESIDENT_ITEMS_KEPT_MS) fs.rmSync(join(dir, file), { force: true });
				else files.push({ file, at: st.mtimeMs });
			} catch (error) {
				log("resident_item_unremoved", { code: codeOf(error) });
			}
		}
		// The newest 50, the one just written among them.
		files.sort((a, b) => b.at - a.at);
		for (const { file } of files.slice(RESIDENT_ITEMS_KEPT - 1)) {
			try {
				fs.rmSync(join(dir, file), { force: true });
			} catch (error) {
				log("resident_item_unremoved", { code: codeOf(error) });
			}
		}
	};
	const itemKey = (target) => `${target.repo}\u0000${target.type}\u0000${target.number}`;
	/**
	 * Bound 4 through a cache: an entry left waiting in the outbox (busy) is judged again on every tick, and its feed scan
	 * (up to 2 MiB read) is not run again while the feed copy's day files are as they were and the judgement is under a
	 * minute old (so a line that aged past 7 days is judged again within a minute).
	 */
	const feedNames = (name, target) => {
		const sig = residentFeedSignature(residentsDir, name, { now: now(), fs });
		let cached = feedCache.get(name);
		if (!cached || sig === null || cached.sig !== sig || now() - cached.at >= RESIDENT_READ_FEED_CACHE_MS || now() < cached.at) {
			cached = { sig, at: now(), hits: new Map() };
			feedCache.set(name, cached);
		}
		const key = itemKey(target);
		if (sig !== null && cached.hits.has(key)) return cached.hits.get(key);
		const named = residentFeedNames(residentsDir, name, target, { now: now(), fs });
		if (sig !== null) cached.hits.set(key, named);
		return named;
	};
	/** The file of the same item read in the last ten minutes, read back, or null. */
	const reusable = (name, target) => {
		const seen = recent.get(name)?.get(itemKey(target));
		if (!seen || now() < seen.at || now() - seen.at >= RESIDENT_READ_REUSE_MS) return null;
		let fd;
		try {
			fd = fs.openSync(join(residentPaths(residentsDir, name).items, `${seen.id}.json`), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
		} catch {
			return null;
		}
		try {
			const st = fs.fstatSync(fd);
			if (!st.isFile() || st.size > ITEM_FILE_READ_MAX) return null;
			const doc = JSON.parse(fs.readFileSync(fd, "utf8"));
			return isPlain(doc) && doc.v === RESIDENT_ITEM_FILE_VERSION && doc.kind === "item" && doc.state === "read" && sameTarget(doc.item, target) && typeof doc.framed === "string" ? doc : null;
		} catch {
			return null;
		} finally {
			fs.closeSync(fd);
		}
	};
	const remember = (name, target, id, at) => {
		let map = recent.get(name);
		if (!map) {
			map = new Map();
			recent.set(name, map);
		}
		map.set(itemKey(target), { id, at });
		for (const [key, seen] of map) if (now() - seen.at >= RESIDENT_READ_REUSE_MS) map.delete(key);
	};

	/**
	 * Whether `id` is settled already, read again right before a file is written: a pass that listed the settlements
	 * before a read of the same id settled `read` must never write a refusal over that read's file (or a reuse over a
	 * refusal's). A store that cannot say answers false, and the store's own `settled` still holds the settlement.
	 */
	const settledAlready = async (name, id) => {
		if (typeof store.outboxSettlements !== "function") return false;
		try {
			const listed = await store.outboxSettlements(name);
			return listed?.ok === true && isPlain(listed.settlements) && Object.hasOwn(listed.settlements, id);
		} catch {
			return false;
		}
	};

	/** A refusal before any forge call: its file, then its settlement, counted in the hour, then its row. */
	const refuseNow = async ({ name, id, target, reason, fence, held }) => {
		if (!held()) return { fenced: true };
		if (await settledAlready(name, id)) return { settled: true };
		writeItem(name, id, residentItemFileOf({ id, target, at: now(), reason }));
		const out = await store.takeRead({ name, outbox: id, refuse: reason, fence });
		if (out.refused === "fenced") return { fenced: true };
		if (out.refused === "settled") return { settled: true };
		if (out.error || out.refused === "invalid" || out.refused === "state-invalid") return { failed: out.error ?? out.refused };
		refusedRow(name, target, reason, out.over === true);
		return { answered: "refused" };
	};

	/** One taken read: the forge asked under the deadline, then the file, the settlement, the row. Never throws. */
	const runOne = async (job, q) => {
		const controller = new AbortController();
		q.controller = controller;
		let timer;
		const deadline = new Promise((resolve) => {
			timer = timers.setTimeout(() => {
				controller.abort();
				resolve({ late: true });
			}, deadlineMs);
			// A read in flight never holds a stopping worker's process open.
			timer?.unref?.();
		});
		let got = null;
		let reason = null;
		try {
			const reading = Promise.resolve().then(() => forge.read({ ...job.target, signal: controller.signal }));
			const answer = await Promise.race([reading.then((value) => ({ value })), deadline]);
			if (answer.late) reason = "unreadable";
			else got = answer.value;
		} catch (error) {
			reason = error?.status === 404 ? "not-found" : error?.unconfigured === true ? "forge-unconfigured" : "unreadable";
			if (reason === "unreadable") log("resident_item_unread", { name: job.name, code: Number.isSafeInteger(error?.status) ? `http-${error.status}` : codeOf(error) });
		} finally {
			timers.clearTimeout(timer);
			if (q.controller === controller) q.controller = null;
		}
		// A holder that lost the lease, or a resident forgotten meanwhile, writes nothing: the next holder takes it again.
		if (q.generation !== job.generation || !job.held()) return;
		const at = now();
		let text = null;
		if (reason === null) {
			const fields = residentItemFields(got, { redact: makeRedactor({ values: job.secretValues }) });
			text = fields === null ? null : residentItemFileOf({ id: job.id, target: job.target, at, fields });
			if (text === null) reason = "unreadable";
		}
		if (reason !== null) text = residentItemFileOf({ id: job.id, target: job.target, at, reason });
		// The file first: a read settled `read` always has its file. One that could not be written stays unsettled, and
		// is taken again (and counted) on a later read of the outbox.
		if (!writeItem(job.name, job.id, text)) return;
		if (reason === null) remember(job.name, job.target, job.id, at);
		const out = await store.settleRead({ name: job.name, outbox: job.id, state: reason === null ? "read" : "refused", ...(reason !== null ? { reason } : {}), fence: job.fence });
		if (out.refused === "fenced" || out.error) return;
		if (reason === null) row({ event: "item-read", name: job.name, item: residentItemRef(job.target) });
		else row({ event: "item-read-refused", name: job.name, reason, item: residentItemRef(job.target) });
		try {
			job.settled();
		} catch {
			// the caller's own bookkeeping; the answer is written
		}
	};
	const drain = async (name, q) => {
		if (q.active) return;
		q.active = true;
		try {
			while (q.waiting.length > 0) {
				const job = q.waiting.shift();
				if (job.generation !== q.generation) continue;
				try {
					await runOne(job, q);
				} catch (error) {
					log("resident_item_unread", { name, code: codeOf(error) });
				} finally {
					q.ids.delete(job.id);
				}
			}
		} finally {
			q.active = false;
		}
	};

	return {
		async take({ name, id, read, entry, lease, held = () => true, secretValues = [], settled = () => {} } = {}) {
			const fence = fenceOf(lease);
			if (fence === null || !held()) return { fenced: true };
			if (typeof id !== "string" || !RESIDENT_OUTBOX_ID_RE.test(id)) return { failed: "invalid" };
			const q = queueOf(name);
			if (q.ids.has(id)) return { pending: true };
			// 1 to 4, free: the shape, the entry, its repositories, its own feed copy.
			const target = residentReadTarget(read);
			if (target === null) return refuseNow({ name, id, target: null, reason: "outbox-invalid", fence, held });
			if (entry?.forgeRead !== true) return refuseNow({ name, id, target, reason: "not-declared", fence, held });
			if (!Array.isArray(entry.reads?.repos) || !entry.reads.repos.includes(target.repo)) return refuseNow({ name, id, target, reason: "not-in-reads", fence, held });
			if (!feedNames(name, target)) return refuseNow({ name, id, target, reason: "not-in-feed", fence, held });
			// 5: the same item's file of the last ten minutes, under this id, counted toward nothing.
			const reuse = reusable(name, target);
			if (reuse !== null) {
				if (!held()) return { fenced: true };
				if (await settledAlready(name, id)) return { settled: true };
				// Marked `reused`, so a desk tells it from a fresh read and is not woken by it (it asked for what it holds).
				if (!writeItem(name, id, `${JSON.stringify({ ...reuse, id, reused: true })}\n`)) return { failed: "unwritable" };
				const out = await store.settleRead({ name, outbox: id, state: "read", fence });
				if (out.refused === "fenced") return { fenced: true };
				if (out.refused === "settled") return { settled: true };
				if (!out.ok) return { failed: out.error ?? out.refused ?? "message-store-error" };
				row({ event: "item-read", name, reason: "reused", item: residentItemRef(target) });
				return { answered: "read" };
			}
			// 6, free: a forge this worker has.
			if (!forge.configured(target.repo.slice(0, target.repo.indexOf(":")))) return refuseNow({ name, id, target, reason: "forge-unconfigured", fence, held });
			// 7: one in flight and four waiting; the rest wait in the outbox, uncounted.
			if ((q.active ? 1 : 0) + q.waiting.length >= 1 + RESIDENT_READ_WAITING_MAX) return { busy: true };
			// 8: the hour, counted in the store; the read itself is taken and not yet settled.
			if (!held()) return { fenced: true };
			const took = await store.takeRead({ name, outbox: id, fence });
			if (took.refused === "fenced") return { fenced: true };
			if (took.refused === "settled") return { settled: true };
			if (took.over === true) {
				// Settled refused by the store: its file now, after the settlement, since only the script knew.
				writeItem(name, id, residentItemFileOf({ id, target, at: now(), reason: took.refused }));
				refusedRow(name, target, took.refused, true);
				return { answered: "refused" };
			}
			if (!took.ok) return { failed: took.error ?? took.refused ?? "message-store-error" };
			q.ids.add(id);
			q.waiting.push({ name, id, target, fence, held, secretValues: [...secretValues], settled, generation: q.generation });
			// Not awaited: the tick never waits on a forge.
			drain(name, q).catch(() => {});
			return { pending: true };
		},
		pending(name) {
			return [...(queues.get(name)?.ids ?? [])];
		},
		forget(name) {
			const q = queues.get(name);
			if (q) {
				q.generation += 1;
				q.waiting.length = 0;
				q.ids.clear();
				q.controller?.abort();
			}
			recent.delete(name);
			overSaid.delete(name);
			feedCache.delete(name);
		},
	};
}
