/**
 * A resident's copy of the job lifecycle feed (issue #1136, `INT-JOB-LIFECYCLE-FEED` "Residents",
 * `INT-RESIDENT-RUNTIME-CONTRACT` "Mounts"): the worker tails this host's feed (`readLifecycleFeed`) and appends the lines
 * the resident's `reads` names to `<residentsDir>/<name>/feed/YYYY-MM-DD.jsonl`, which is mounted read-only at `/feed`.
 * The host's feed is never mounted into any container: a resident sees the jobs of its own population and no other.
 *
 * A line is copied when its `trigger` is one of `reads.triggers` (a cron schedule's, a local listener's or a watch rule's
 * id: a forge trigger is named by its position, which no id can be, so a resident follows forge jobs by `reads.repos`),
 * its target's forge-qualified repository is one of `reads.repos` (the item's type is not looked at), or its target's
 * folder is, or lies inside, one of `reads.folders`. Judged on the line alone, never with a read of Valkey. A resident
 * with no `reads` has an empty copy and costs no read.
 *
 * The cursor into the host's feed is kept per resident in `<residentsDir>/<name>/feed/.cursor` (written by tmp file and
 * rename). Lines are appended first and the cursor moved after, so a worker that dies between the two copies those lines
 * again on its next pass: a line may appear twice, and the resident's own cursor in `/state` is what reads each once.
 * Lines can be missed too: a resident new to this host, or one whose cursor this reader cannot take, starts at the start
 * of the current UTC day, and the day files are reaped on `PI_LOG_RETENTION_DAYS`, as the host's are
 * (`makeResidentFeedReaper`).
 */

import * as nodeFs from "node:fs";
import { join } from "node:path";
import { lifecycleLineOf, readLifecycleFeed } from "./lifecycle-feed.mjs";
import { residentPaths } from "./residents.mjs";

/** The cursor file in a resident's feed folder. */
export const RESIDENT_FEED_CURSOR = ".cursor";
/** How many reads of the host's feed (each at most 500 lines) one pass takes before it leaves the rest for the next. */
export const RESIDENT_FEED_READS_PER_PASS = 4;
const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const DAY_MS = 86_400_000;
const codeOf = (err) => (typeof err?.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(err.code) ? err.code : "error");

/** Whether `line` belongs in the copy of a resident whose entry reads `reads` (`{ triggers, repos, folders }`). */
export function residentReadsLine(line, reads) {
	if (line === null || typeof line !== "object" || !reads) return false;
	if (typeof line.trigger === "string" && (reads.triggers ?? []).includes(line.trigger)) return true;
	const target = line.target;
	if (target && typeof target.repo === "string" && (reads.repos ?? []).includes(target.repo)) return true;
	if (target && typeof target.folder === "string") return (reads.folders ?? []).some((folder) => target.folder === folder || target.folder.startsWith(`${folder}/`));
	return false;
}

const readsAnything = (reads) => Boolean(reads) && ["triggers", "repos", "folders"].some((k) => Array.isArray(reads[k]) && reads[k].length > 0);

/**
 * The feed copier for this host. `logsDir` is the host feed's logs folder, `residentsDir` `PI_RESIDENTS_DIR`, `now` the
 * clock (the starting day and the reader's day boundary), `fs` a seam.
 *
 *   sync(entry)  one pass for one resident: `{ copied, cursor }`, `{ copied: 0, cursor: null }` for a resident that reads
 *                nothing, or `{ unreadable: code }` when the host's feed, the cursor or the copy could not be read or
 *                written (the cursor then stays where it was). Never throws.
 */
export function makeResidentFeedFilter({ logsDir, residentsDir, fs = nodeFs, now = () => Date.now(), read = readLifecycleFeed, log = () => {} }) {
	return {
		sync(entry) {
			if (!readsAnything(entry?.reads)) return { copied: 0, cursor: null };
			let paths;
			try {
				paths = residentPaths(residentsDir, entry.name);
				fs.mkdirSync(paths.feed, { recursive: true, mode: 0o700 });
			} catch (err) {
				return { unreadable: codeOf(err) };
			}
			const cursorPath = join(paths.feed, RESIDENT_FEED_CURSOR);
			let cursor;
			try {
				cursor = String(fs.readFileSync(cursorPath, "utf8")).trim();
			} catch (err) {
				if (err?.code !== "ENOENT") return { unreadable: codeOf(err) };
				cursor = `${new Date(now()).toISOString().slice(0, 10)}:0`;
			}
			let copied = 0;
			for (let pass = 0; pass < RESIDENT_FEED_READS_PER_PASS; pass++) {
				const answer = read({ logsDir, after: cursor, fs, now });
				if (answer.refused) {
					// A cursor this reader cannot take (a hand edit, a torn write): start again at today's start rather than stop
					// the copy for good. The resident's own cursor in /state reads past what it already has.
					log("resident_feed_cursor_reset", { name: entry.name });
					cursor = `${new Date(now()).toISOString().slice(0, 10)}:0`;
					continue;
				}
				if (answer.unreadable) return { unreadable: answer.unreadable };
				const byDay = new Map();
				for (const line of answer.lines) {
					if (!residentReadsLine(line, entry.reads)) continue;
					const day = typeof line.ts === "string" ? line.ts.slice(0, 10) : cursor.slice(0, 10);
					byDay.set(day, `${byDay.get(day) ?? ""}${JSON.stringify(line)}\n`);
				}
				try {
					for (const [day, text] of byDay) fs.appendFileSync(join(paths.feed, `${day}.jsonl`), text, { flag: "a", mode: 0o600 });
					const moved = answer.next ?? cursor;
					if (moved !== cursor) {
						const tmp = `${cursorPath}.${process.pid}.tmp`;
						fs.writeFileSync(tmp, `${moved}\n`, { mode: 0o600 });
						fs.renameSync(tmp, cursorPath);
					}
				} catch (err) {
					return { unreadable: codeOf(err) };
				}
				copied += [...byDay.values()].reduce((n, text) => n + text.split("\n").length - 1, 0);
				const caughtUp = answer.next === null || answer.next === cursor || answer.lines.length === 0;
				cursor = answer.next ?? cursor;
				if (caughtUp) break;
			}
			return { copied, cursor };
		},
	};
}

/** How many lines `readResidentFeedCopy` answers at most, and how much of each day file's end it reads. */
export const RESIDENT_FEED_READ_LINES_MAX = 200;
export const RESIDENT_FEED_READ_BYTES_MAX = 256 * 1024;

/**
 * The newest lines of `name`'s feed copy on this host, newest first (issue #1136, the console's resident page): from its
 * two newest day files, at most `limit` lines (1 to `RESIDENT_FEED_READ_LINES_MAX`) from at most
 * `RESIDENT_FEED_READ_BYTES_MAX` of each file's end, every line rebuilt through the feed's own rules (`lifecycleLineOf`),
 * so a file edited by hand returns nothing a writer could not have written; a line that is not one is left out, and a
 * read that starts inside a line drops that part. A day file that is a link is not opened (`O_NOFOLLOW`), and one that is
 * not a regular file (a FIFO) is opened without waiting (`O_NONBLOCK`) and left out (issue #1359); the folders
 * above it are the resident's own and are read as they are. `{ lines, days }` (`days`, the day files the copy holds), or
 * `{ lines: null, unreadable: code }` when the folder or a file is there and could not be read. A resident with no feed
 * folder on this host holds no lines and says so (`absent: true`), so a reader tells a copy not found from an empty one.
 */
export function readResidentFeedCopy(residentsDir, name, { limit = 50, fs = nodeFs } = {}) {
	const cap = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), RESIDENT_FEED_READ_LINES_MAX) : 50;
	const feed = residentPaths(residentsDir, name).feed;
	let names;
	try {
		names = fs.readdirSync(feed);
	} catch (err) {
		if (err?.code === "ENOENT") return { lines: [], days: 0, absent: true };
		return { lines: null, unreadable: codeOf(err) };
	}
	const days = names.filter((file) => DAY_FILE_RE.test(file)).sort().reverse();
	const lines = [];
	for (const file of days.slice(0, 2)) {
		let fd;
		try {
			// Issue #1359: O_NONBLOCK, as a resident's page reads this on every load: a FIFO named as a day file opens at once
			// and is left out below, where a blocking open would hold the page for ever.
			fd = fs.openSync(join(feed, file), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch (err) {
			if (err?.code === "ENOENT") continue;
			return { lines: null, unreadable: codeOf(err) };
		}
		let text;
		try {
			const st = fs.fstatSync(fd);
			// What is not a regular file (a FIFO, a folder) holds no line of its feed: left out, as a missing day is.
			if (!st.isFile()) continue;
			const length = Math.min(st.size, RESIDENT_FEED_READ_BYTES_MAX);
			const buffer = Buffer.alloc(length);
			fs.readSync(fd, buffer, 0, length, st.size - length);
			text = buffer.toString("utf8");
			if (length < st.size) text = text.slice(text.indexOf("\n") + 1);
		} catch (err) {
			return { lines: null, unreadable: codeOf(err) };
		} finally {
			fs.closeSync(fd);
		}
		const read = [];
		for (const raw of text.split("\n")) {
			if (raw === "") continue;
			let value;
			try {
				value = JSON.parse(raw);
			} catch {
				continue;
			}
			const line = lifecycleLineOf(value);
			if (line !== null) read.push(line);
		}
		lines.push(...read.reverse());
		if (lines.length >= cap) break;
	}
	return { lines: lines.slice(0, cap), days: days.length };
}

/**
 * The reaper of every resident's feed copy on this host (`<residentsDir>/*\/feed/YYYY-MM-DD.jsonl`), on
 * `PI_LOG_RETENTION_DAYS` as the host's feed is (`makeLifecycleFeedReaper`): a day file whose last write is older than
 * the retention goes; 0 keeps everything; only day files are touched, never the cursor or anything else. Never throws.
 */
export function makeResidentFeedReaper({ residentsDir, retentionDays, fs = nodeFs, now = () => Date.now(), log = () => {} }) {
	return async function reapResidentFeeds({ stopped = () => false } = {}) {
		if (!Number.isSafeInteger(retentionDays) || retentionDays <= 0 || typeof residentsDir !== "string" || residentsDir === "") return;
		let names;
		try {
			names = fs.readdirSync(residentsDir);
		} catch (err) {
			if (err?.code !== "ENOENT") log("resident_feed_reaper_skipped", { reason: codeOf(err) });
			return;
		}
		const cutoff = now() - retentionDays * DAY_MS;
		for (const name of names) {
			let feed;
			try {
				feed = residentPaths(residentsDir, name).feed;
			} catch {
				continue;
			}
			let files;
			try {
				files = fs.readdirSync(feed);
			} catch {
				continue;
			}
			for (const file of files) {
				await new Promise((resolve) => setImmediate(resolve));
				if (stopped()) return;
				if (!DAY_FILE_RE.test(file)) continue;
				try {
					const st = fs.lstatSync(join(feed, file));
					if (st.isFile() && st.mtimeMs < cutoff) {
						fs.unlinkSync(join(feed, file));
						log("reaped_resident_feed", { name, file });
					}
				} catch (err) {
					log("resident_feed_reaper_skipped", { name, file, reason: codeOf(err) });
				}
			}
		}
	};
}
