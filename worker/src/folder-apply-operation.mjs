/**
 * Apply and "See the change" on the machine that has the folder (issue #1358, `DES-FOLDER-TASK`, `INT-FOLDER-CHANGES`).
 *
 * SEEN. A console asks for a change over the deployment's own Valkey, `folder-change:request:<host>`, and this host answers on
 * `folder-change:reply:<nonce>`: what pi changed, line by line, how each file of the folder stands to it now, and the digest of
 * both. PUB/SUB AND NOTHING ELSE, as the kept files are read (artifacts-channel.mjs): no key, no queue and no copy ever holds a
 * line of a person's files. A request names a task and nothing else, never a path. New task asks of a folder the same way, by its
 * path's digest, before there is a task (folder-look.mjs).
 *
 * WRITTEN. A person's confirm is the task's own step, `asked`, with that digest. This host begins it with one compare and set, so two
 * presses, two consoles and a host that comes back make one Apply; it then looks again, and another state of the folder or of the
 * change writes nothing. No job works in the folder meanwhile, and none is kept out longer than the writing takes.
 *
 * THIS HOST'S DISK COMES FIRST. Before it looks at what is asked, `resume` ends what it was writing when it stopped, whatever the record
 * says, and tells the record: a Valkey that lost its last second never makes a half written folder look untouched, nor one Apply two.
 *
 * PUT BACK. What an Apply wrote over and git has no copy of is kept for seven days (folder-kept.mjs). A person's Put them back goes the
 * same way as their Apply, the question `{ id, kept }`, the confirm and the steps, once.
 */
import { randomBytes } from "node:crypto";
import { applyChange, clearJournal, journalsOf, lookAtChange, lookAtKept, putKeptBack, recover, wouldKeep } from "./folder-apply.mjs";
import { FOLDER_VIEW_LIMITS, changeDirOf, readChange } from "./folder-change.mjs";
import { keepFrom, readKept } from "./folder-kept.mjs";
import { FOLDER_KEPT_NAMED, FOLDER_SIZE_SAID_BYTES, appliedStep, applyingStep, folderTaskPending, keptStaysStep, putBackStep, puttingBackStep, undoneStep } from "./folder-tasks.mjs";
import { FOLDER_LOOK_EXACT_MS, FOLDER_LOOK_MS, folderDigest, folderLookOf } from "./folder-look.mjs";
import { LOCAL_ITEM_RE } from "./local-item.mjs";
import { openPlain } from "./folder-tree.mjs";
import { knownUmask } from "./umask.mjs";
import { join } from "node:path";

export const FOLDER_CHANGE_REQUEST_PREFIX = "folder-change:request:";
export const FOLDER_CHANGE_REPLY_PREFIX = "folder-change:reply:";
export const FOLDER_CHANGE_REQUEST_MAX = 256;
/** The view's own bound and the room its names and the look take beside it. */
export const FOLDER_CHANGE_REPLY_MAX = 4 * FOLDER_VIEW_LIMITS.bytes;
export const FOLDER_CHANGE_READ_MS = 10_000;
export { FOLDER_LOOK_EXACT_MS };
export const FOLDER_CHANGE_CONCURRENCY = 2;
const MISFITS_SAID = 100;
const NONCE = /^[a-f0-9]{32}$/;
const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const KEPT_ID = /^[a-f0-9]{16}$/;
const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** What pi changed as the page draws it, or null: the view this host wrote beside the change, for that change. */
async function viewOf(root, item, digest) {
	const open = await openPlain(join(changeDirOf(root, item), "view.json"));
	if (open === null) return null;
	try {
		if (open.stat.size > FOLDER_CHANGE_REPLY_MAX) return null;
		const view = JSON.parse(await open.handle.readFile("utf8"));
		return view?.digest === digest && Array.isArray(view.files) ? view.files : null;
	} catch {
		return null;
	} finally {
		await open.handle.close();
	}
}

/**
 * The operation. `tasks` is `makeFolderTasks`'s, `changesDir` the changes of this `host`, `hold(folder)` keeps jobs out of the folder itself:
 * `{ release }`, or null while one works there. `refuses(task)` why nothing is written in the task's folder now, or null: `folder-gone` where
 * it is not this project's any more by this host's own projects file, or not there, and `run-roots` where this host lets no run start in it.
 * A record in Valkey alone never says where a change is written. `much`: the bytes of copies from which on a page says that they are there.
 * `umask` is this process's own file mask, which it never reads itself (`knownUmask`, umask.mjs).
 */
export function makeFolderApply({ tasks, changesDir, umask, host = "worker", refuses = async () => null, hold = () => ({ release: () => {} }), look = lookAtChange, write = applyChange, lookKept = lookAtKept, writeBack = putKeptBack, much = FOLDER_SIZE_SAID_BYTES, now = Date.now, log = () => {} }) {
	const mask = knownUmask(umask);
	const unreadOf = (error) => ({ error: error?.code === "ENOENT" ? "folder-gone" : "folder-unread" });
	/** How the change of `item` stands now, with what it holds: `{ change }` as a console takes it, or `{ missing: true }`. */
	async function show(item) {
		const task = await tasks.read(item);
		if (task === null || task.closed || task.change === null) return { missing: true };
		const seen = await look({ root: changesDir, item, folder: task.folder }).catch(unreadOf);
		if (seen === null) return { missing: true };
		if (seen.error) return seen;
		// The change on this disk is not the one the task has: a run's end was not written down.
		if (seen.change.digest !== task.change.digest) return { error: "change-other" };
		const files = await viewOf(changesDir, item, seen.change.digest);
		const keeps = await wouldKeep(seen);
		return { change: { item, n: task.change.n, digest: seen.change.digest, expected: seen.digest, files, keeps, misfits: seen.misfits.slice(0, MISFITS_SAID), misfitsMore: Math.max(0, seen.misfits.length - MISFITS_SAID) } };
	}

	/** How what Apply kept of the person's stands now, on its way back, or `{ missing: true }`. */
	async function showKept(item) {
		const task = await tasks.read(item);
		if (task?.kept?.state !== "kept") return { missing: true };
		const now = await lookKept({ root: changesDir, item, id: task.kept.id, folder: task.folder }).catch(unreadOf);
		if (now === null) return { missing: true };
		if (now.error) return now;
		return { kept: { item, id: task.kept.id, expected: now.digest, files: now.kept.files.map((f) => ({ path: f.path, how: f.how, ...(now.stays.includes(f.path) && { stays: true }), ...(now.commits.includes(f.path) && { committed: true }) })), misfits: now.misfits.slice(0, MISFITS_SAID), misfitsMore: Math.max(0, now.misfits.length - MISFITS_SAID) } };
	}

	/**
	 * The two things a person asks for, each as this host does it: Apply, and putting back what one kept. `id` what a journal of this host and the
	 * task's record both name it by, `begin`, `done` and `stays` the task's steps.
	 */
	const WAYS = {
		apply: {
			said: "folder_change", id: (task) => task.change?.digest, open: (task) => ["waiting", "asked", "applying"].includes(task.change?.state),
			here: async ({ item, change }) => (await readChange(changesDir, item))?.digest === change.digest,
			write: async ({ item, folder, change }) => write({ root: changesDir, item, folder, expected: change.expected, by: change.by, host, umask: mask, now: await later() }),
			begin: (task) => (t, at) => applyingStep(t, { digest: task.change.digest, at }),
			done: (got) => (t, at) => appliedStep(t, { ...got, at }),
			stays: (got) => (t, at) => undoneStep(t, { digest: got.digest, left: got.left, copies: got.copies, since: got.since, at, ...got.undone }),
		},
		back: {
			said: "folder_kept", id: (task) => task.kept?.id, open: (task) => ["kept", "asked", "putting"].includes(task.kept?.state),
			here: async ({ item, kept }) => (await readKept(changesDir, item, kept.id)) !== null,
			write: async ({ item, folder, kept }) => writeBack({ root: changesDir, item, id: kept.id, folder, expected: kept.expected, by: kept.by, host, umask: mask, now: await later() }),
			begin: (task) => (t, at) => puttingBackStep(t, { id: task.kept.id, at }),
			done: (got) => (t, at) => putBackStep(t, { ...got, at }),
			stays: (got) => (t, at) => keptStaysStep(t, { id: got.id, left: got.left, since: got.since, at, ...got.undone }),
		},
	};
	const idOf = (got) => (got.way === "apply" ? got.digest : got.id);

	/** Now, by whichever of this host's clock and Valkey's is later: one that is behind never makes anything older than it is. */
	const later = async () => Math.floor(Math.max(now(), await tasks.now()));
	/**
	 * The time the seven days of what `got` kept begin, written into its sets before anyone is told of it: the one its task's record has already, where
	 * this is told a second time, or now. Undefined where nothing was kept.
	 */
	async function daysFrom(item, got) {
		const own = got.way === "apply" ? got.id : undefined;
		const ids = [own, got.left?.id].filter((id) => id !== undefined);
		if (ids.length === 0) return undefined;
		const task = await tasks.read(item);
		const told = [task?.kept, ...(task?.left ?? [])].filter((k) => ids.includes(k?.id)).map((k) => Date.parse(k.at));
		const since = told.length > 0 ? Math.max(...told) : await later();
		for (const id of ids) await keepFrom(changesDir, item, id, since);
		return since;
	}

	/** What an Apply that did not go in had copied of the folder first (folder-kept.mjs): it stays its days, and is said where it is much. */
	async function copiesOf(item, id) {
		const set = id === undefined ? null : await readKept(changesDir, item, id);
		const copied = (set?.files ?? []).filter((f) => f.was !== null);
		const bytes = copied.reduce((sum, f) => sum + f.was.size, 0);
		return bytes > much ? { id, files: copied.length, bytes } : undefined;
	}

	/** Write down in the task's record how one ended, and then let its journal go. A record about another change by now is left as it is. */
	async function writeDown(item, said) {
		const got = { ...said, since: await daysFrom(item, said), ...(said.way === "apply" && said.undone && { copies: await copiesOf(item, said.id) }) };
		const way = WAYS[got.way];
		const written = await tasks.step(item, got.applied ? way.done(got) : way.stays(got));
		log(`${way.said}_${got.applied ? "applied" : "undone"}`, { item, ...(got.undone && { why: got.undone.why }), ...(got.kept && { kept: got.kept.files }), ...(got.left && { left: got.left.files }), written: written !== null });
		await clearJournal({ root: changesDir, item, since: got.since });
		if (got.applied) receipts.set(item, { way: got.way, id: idOf(got), got });
	}

	/** What this host's journals say is in, by the task, so a record that went back in time is put right. */
	const receipts = new Map();
	/**
	 * Before anything else is done for any task, in whatever state its record is: what this host was writing when it stopped is put back or
	 * ended, and a record that does not know of an Apply that is in is told. `rows` the tasks as they stand.
	 */
	async function resume(rows) {
		const records = new Map(rows.map((row) => [row.item, row.task]));
		for (const item of await journalsOf(changesDir)) {
			if (receipts.has(item)) continue;
			const got = await recover({ root: changesDir, item, host, now: now() });
			if (got === null) await clearJournal({ root: changesDir, item });
			else if (got.theirs) continue;
			else if (got.stuck) stuck(item);
			else if (got.done) receipts.set(item, { way: got.way, id: idOf(got), got });
			else await writeDown(item, got);
		}
		for (const [item, { way, id, got }] of receipts) {
			const task = records.get(item) ?? null;
			if (task !== null && WAYS[way].id(task) === id && WAYS[way].open(task)) await tasks.step(item, WAYS[way].done(got));
		}
	}
	/** Said once for as long as it lasts: it is tried again at every look. */
	const stuck = (item) => { if (!stuckOn.has(item)) log("folder_change_stuck", { item }); stuckOn.add(item); };
	const stuckOn = new Set();

	/** One thing a person asked for. Called one at a time (folder-task-taker.mjs), after `resume`. */
	async function settle(task) {
		const { item } = task;
		const pending = folderTaskPending(task);
		if (pending === null) return;
		const way = WAYS[pending];
		// Two machines that go by one name: the one that has nothing of it leaves it alone.
		if (!(await way.here(task))) return;
		const ended = (got) => writeDown(item, { way: pending, digest: task.change.digest, id: task.kept?.id, ...got });
		// It was begun, and this host has no journal of it: it stopped before the first file.
		if (["applying", "putting"].includes((pending === "apply" ? task.change : task.kept).state)) return void ((await journalOpen(item)) || (await ended({ undone: { why: "host-stopped" } })));
		const no = await refuses(task);
		if (no !== null) return void (await ended({ undone: { why: no } }));
		const held = hold(task.folder);
		if (held === null) return void (await ended({ undone: { why: "in-use" } }));
		try {
			if ((await tasks.step(item, way.begin(task))) === null) return;
			// From here the disk may say something new of it.
			receipts.delete(item);
			stuckOn.delete(item);
			const got = await way.write(task);
			if (got.stuck) return void stuck(item);
			await ended(got.stale ? { undone: { why: "changed", ...(got.path && { path: got.path }) } } : got);
		} finally {
			held.release();
		}
	}
	/** Whether a journal of this host for `item` is still to be ended, by `resume` or by another worker. */
	const journalOpen = async (item) => { const got = await recover({ root: changesDir, item, host, now: now() }).catch(() => ({ stuck: true })); return got !== null && got.done !== true; };

	return { show, showKept, resume, settle };
}

/**
 * Answer a console's questions: how a task's change stands (`show(item)`), how what Apply kept does (`showKept(item)`), and what a folder of
 * this host's projects is (`look(digest)`, null for one that is not here). `{ close() }` once subscribed; rejects where that fails.
 */
export async function serveFolderChanges({ redis, host, show, showKept = async () => ({ missing: true }), look = async () => null, timeoutMs = 5000 }) {
	if (typeof host !== "string" || !HOST.test(host)) throw new TypeError("invalid folder change host");
	const sub = redis.duplicate();
	sub.on("error", () => {});
	const channel = FOLDER_CHANGE_REQUEST_PREFIX + host;
	let active = 0;
	let closed = false;
	const receive = async (from, body) => {
		if (closed || from !== channel || typeof body !== "string" || Buffer.byteLength(body) > FOLDER_CHANGE_REQUEST_MAX) return;
		let m;
		try { m = JSON.parse(body); } catch { return; }
		if (!isObject(m) || !NONCE.test(m.id ?? "")) return;
		let answer;
		const folder = Object.hasOwn(m, "folder");
		const kept = Object.hasOwn(m, "kept");
		const exact = folder && m.exact === true;
		if (Object.keys(m).length !== (exact ? 3 : 2) || !(folder ? DIGEST.test(m.folder ?? "") : LOCAL_ITEM_RE.test((kept ? m.kept : m.item) ?? ""))) answer = { error: "invalid-request" };
		else if (active >= FOLDER_CHANGE_CONCURRENCY) answer = { error: "host-busy" };
		else {
			active += 1;
			try {
				answer = folder ? await look(m.folder, { exact }).then((found) => (found === null ? { missing: true } : { folder: { host, ...found } })) : kept ? await showKept(m.kept) : await show(m.item);
			} catch {
				answer = { error: "folder-unread" };
			} finally {
				active -= 1;
			}
		}
		// Another machine of this name may hold it: silence is what a reader takes for "not here".
		if (closed || answer.missing) return;
		let reply = JSON.stringify(answer);
		if (Buffer.byteLength(reply) > FOLDER_CHANGE_REPLY_MAX) reply = JSON.stringify(answer.change ? { change: { ...answer.change, files: null } } : { error: "folder-unread" });
		await redis.publish(FOLDER_CHANGE_REPLY_PREFIX + m.id, reply);
	};
	const onMessage = (from, body) => { receive(from, body).catch(() => {}); };
	sub.on("message", onMessage);
	let timer;
	try {
		await Promise.race([sub.subscribe(channel), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("folder change subscription timed out")), timeoutMs); })]);
	} catch (error) {
		sub.disconnect();
		throw error;
	} finally {
		clearTimeout(timer);
	}
	return { async close() { closed = true; sub.off("message", onMessage); sub.disconnect(); } };
}

const KINDS = new Set(["at", "add", "del", "same"]);
const text = (v, max = 4096) => typeof v === "string" && v.length <= max;
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
/** An answer's object, or the error it is, or null. */
function answered(body) {
	let r;
	try { r = JSON.parse(body); } catch { return null; }
	if (!isObject(r)) return null;
	return typeof r.error === "string" ? { error: ["host-busy", "folder-unread", "folder-gone", "change-other", "invalid-request"].includes(r.error) ? r.error : "folder-unread" } : r;
}
const misfitsOf = (list) => list.filter((m) => isObject(m) && text(m.path) && text(m.why, 64)).map((m) => ({ path: m.path, why: m.why }));
/** A host's answer rebuilt from its closed fields, or null: a page draws nothing a host did not say in this shape. */
export function folderChangeAnswerOf(body, item) {
	const r = answered(body);
	if (r === null || r.error) return r;
	const c = r.change;
	const k = c?.keeps;
	if (!isObject(k) || !whole(k.files) || !whole(k.bytes) || !whole(k.added) || typeof k.over !== "boolean" || !Array.isArray(k.paths) || !k.paths.every((path) => text(path))) return null;
	if (!isObject(c) || c.item !== item || !whole(c.n) || !DIGEST.test(c.digest ?? "") || !DIGEST.test(c.expected ?? "") || !Array.isArray(c.misfits) || !whole(c.misfitsMore) || (c.files !== null && !Array.isArray(c.files))) return null;
	const files = [];
	for (const f of c.files ?? []) {
		if (!isObject(f) || !text(f.path) || !["added", "changed", "deleted", "mode"].includes(f.how)) return null;
		const lines = Array.isArray(f.lines) ? f.lines.filter((l) => Array.isArray(l) && KINDS.has(l[0]) && text(l[1])).map(([kind, line]) => [kind, line]) : [];
		files.push({ path: f.path, how: f.how, was: whole(f.was) ? f.was : null, now: whole(f.now) ? f.now : null, ...(typeof f.exec === "boolean" && { exec: f.exec }), added: whole(f.added) ? f.added : 0, removed: whole(f.removed) ? f.removed : 0, lines, ...Object.fromEntries(["binary", "large", "gone", "cut", "unkept"].filter((k) => f[k] === true).map((k) => [k, true])) });
	}
	return { change: { item, n: c.n, digest: c.digest, expected: c.expected, files: c.files === null ? null : files, keeps: { files: k.files, paths: k.paths.slice(0, FOLDER_KEPT_NAMED), bytes: k.bytes, over: k.over, added: k.added }, misfits: misfitsOf(c.misfits), misfitsMore: c.misfitsMore } };
}
/** The same for what an Apply kept: each file's name and what Apply did to it, and how it stands now. */
export function folderKeptAnswerOf(body, item) {
	const r = answered(body);
	if (r === null || r.error) return r;
	const k = r.kept;
	if (!isObject(k) || k.item !== item || !KEPT_ID.test(k.id ?? "") || !DIGEST.test(k.expected ?? "") || !Array.isArray(k.files) || k.files.length === 0 || !Array.isArray(k.misfits) || !whole(k.misfitsMore)) return null;
	const files = k.files.map((f) => (isObject(f) && text(f.path) && ["added", "changed", "deleted", "mode"].includes(f.how) ? { path: f.path, how: f.how, ...(f.stays === true && { stays: true }), ...(f.committed === true && { committed: true }) } : null));
	return files.includes(null) ? null : { kept: { item, id: k.id, expected: k.expected, files, misfits: misfitsOf(k.misfits), misfitsMore: k.misfitsMore } };
}

/** Ask the channels of `hosts` one question and take the first answer `answerOf` reads, or `{ error: "host-unavailable" }`. Never throws. */
async function askHosts({ redis, hosts, question, answerOf, timeoutMs }) {
	const names = [...new Set(hosts)].filter((name) => HOST.test(String(name)));
	if (!redis || names.length === 0) return { error: "host-unavailable" };
	let sub;
	let timer;
	try {
		const id = randomBytes(16).toString("hex");
		const channel = FOLDER_CHANGE_REPLY_PREFIX + id;
		sub = redis.duplicate();
		sub.on("error", () => {});
		return await new Promise((resolve) => {
			timer = setTimeout(() => resolve({ error: "host-unavailable" }), timeoutMs);
			sub.on("message", (from, body) => {
				if (from !== channel || typeof body !== "string" || Buffer.byteLength(body) > FOLDER_CHANGE_REPLY_MAX) return;
				const answer = answerOf(body);
				if (answer !== null) resolve(answer);
			});
			Promise.resolve()
				.then(() => sub.subscribe(channel))
				.then(() => Promise.all(names.map((name) => redis.publish(FOLDER_CHANGE_REQUEST_PREFIX + name, JSON.stringify({ id, ...question })))))
				.catch(() => resolve({ error: "host-unavailable" }));
		});
	} catch {
		return { error: "host-unavailable" };
	} finally {
		clearTimeout(timer);
		try { sub?.disconnect(); } catch {}
	}
}

/**
 * What the folder at `folder` is (`folderLookOf`'s fields and `host`), from the first of `hosts` that has it, or `{ error }`. Only its path's digest
 * goes out. `exact` for the digest of what would go along.
 */
export const readFolderLook = ({ redis, hosts, folder, exact = false, timeoutMs = exact ? FOLDER_LOOK_EXACT_MS : FOLDER_LOOK_MS }) => askHosts({
	redis, hosts, timeoutMs, question: { folder: folderDigest(folder), ...(exact && { exact }) },
	answerOf: (body) => {
		let r;
		try { r = JSON.parse(body); } catch { return null; }
		if (typeof r?.error === "string") return { error: "folder-unread" };
		const look = folderLookOf(r?.folder);
		return look === null || !HOST.test(String(r.folder.host)) ? null : { host: r.folder.host, ...look };
	},
});

/**
 * Ask `host` for the change of `item`, as it stands now: `{ change }`, or `{ error }`, `host-unavailable` where no answer came in time.
 * The host reads the folder for every question, so what is shown is never older than the question. Never throws.
 */
export async function readFolderChange({ redis, host, item, timeoutMs = FOLDER_CHANGE_READ_MS }) {
	if (!LOCAL_ITEM_RE.test(String(item))) return { error: "host-unavailable" };
	return askHosts({ redis, hosts: [host], timeoutMs, question: { item }, answerOf: (body) => folderChangeAnswerOf(body, item) });
}

/** Ask `host` how what Apply kept for `item` stands now, as `readFolderChange` does for the change: `{ kept }`, or `{ error }`. */
export async function readFolderKept({ redis, host, item, timeoutMs = FOLDER_CHANGE_READ_MS }) {
	if (!LOCAL_ITEM_RE.test(String(item))) return { error: "host-unavailable" };
	return askHosts({ redis, hosts: [host], timeoutMs, question: { kept: item }, answerOf: (body) => folderKeptAnswerOf(body, item) });
}
