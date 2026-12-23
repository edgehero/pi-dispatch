/**
 * What the egress proxy refused, and whose job asked (issue #1416, REQ-EGRESS-ALLOWLIST, INT-EGRESS-REFUSALS-KEY). A job behind
 * the policy that asks for a host no list allows gets a 403, and until now the only trace was the agent's own words.
 *
 * WHERE IT COMES FROM. The proxy writes one line per refusal to a log on a tmpfs of its own (`REFUSAL_LOG_PATH`, 8 MB, gone with
 * the container). This worker reads what is new every 10 seconds with one command in the proxy, which then empties what it
 * read without telling squid (a hole punched in the file), so nothing is lost and the log never fills on a host that reads it.
 * Not a byte of it is asked for while no job has run since the last read, and one read is out at a time, killed at its bound, so
 * a runtime that does not answer never holds the worker up.
 *
 * WHOSE IT IS. A line names the proxy's own address on the network the request came in on, and a job's network is its alone. So
 * the address is the job, for as long as it runs and a minute after (`makeRefusalBook`). A line that is no job's (a resident's, a
 * shell a person opened, a job of a worker that has restarted) is counted and its host is dropped, since nobody can say
 * whose secrets it might hold.
 *
 * WHAT IS KEPT. A host with the job's secrets taken out (egress-refusal-scrub.mjs) BEFORE anything stores or logs it, its reason,
 * the job's project and automation, and when. Counted once a minute per host and job, so a job in a loop costs one write a
 * minute; at most `JOB_HOSTS_MAX` hosts of one job and `DAY_HOSTS_MAX` rows a day are listed, and the rest are counted. Kept
 * for 7 days in Valkey. A host is what an agent asked for, so only operators read one: every other reader gets counts.
 *
 * Derived and advisory: losing it loses a page's history and no decision.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { hasLists, jobListsOf, NO_LISTS, refusalReasonOf } from "./egress-lists.mjs";
import { REFUSAL_LOG_PATH } from "./egress-proxy-state.mjs";
import { makeHostScrub } from "./egress-refusal-scrub.mjs";
import { PROXY_NETWORKS_FORMAT, proxyAddressesOn, runWithInput } from "./endpoint-grants.mjs";
import { sanitizeJobId } from "./run-history.mjs";
import { matchedEventType } from "./trigger-identity.mjs";

export const REFUSAL_KEY_PREFIX = "egress:refused:";
/** One UTC day's key. */
export const refusalKeyFor = (at) => `${REFUSAL_KEY_PREFIX}${new Date(at).toISOString().slice(0, 10)}`;
export const REFUSAL_KEEP_DAYS = 7;
export const REFUSAL_READ_MS = 10_000;
/** The bound on one read's command. */
export const REFUSAL_READ_TIMEOUT_MS = 8_000;
/** The most of the log one read takes; what is past it is skipped and said. */
export const REFUSAL_READ_BYTES = 2 * 1024 * 1024;
export const DAY_HOSTS_MAX = 500;
export const JOB_HOSTS_MAX = 100;
/** How long a job that ended still owns its address: two reads, and the time one may take. */
export const BOOK_KEEP_MS = 60_000;
/** Runs of one automation refused at the same host before pi-dispatch proposes to allow it. */
export const SUGGEST_RUNS = 3;

const OFFSET_PATH = `${REFUSAL_LOG_PATH}.read`;
const HEAD = "== pi-dispatch refusals ";

/**
 * The read's argv. It keeps its own place beside the log, so a worker that restarts goes on where the last one stopped, and a log
 * that is shorter than its place is a new one. First line: whether there is a log, how much of it was new, and how much of that
 * was skipped. The place is written and the hole punched after the text is out, so a read cut short is read again.
 */
export function readRefusalsArgs(proxy) {
	const script = [
		`f=${REFUSAL_LOG_PATH}; p=${OFFSET_PATH}`,
		`if [ ! -f $f ]; then echo '${HEAD}none 0 0'; exit 0; fi`,
		"o=$(cat $p 2>/dev/null); case $o in ''|*[!0-9]*) o=0;; esac",
		"s=$(stat -c %s $f) || exit 1",
		"[ $s -lt $o ] && o=0",
		"n=$((s-o)); k=0",
		`[ $n -gt ${REFUSAL_READ_BYTES} ] && k=$((n-${REFUSAL_READ_BYTES}))`,
		`echo "${HEAD}log $n $k"`,
		"[ $n -eq 0 ] && exit 0",
		"tail -c +$((o+k+1)) $f | head -c $((n-k)) || exit 1",
		"echo $s > $p",
		"fallocate -p -o 0 -l $s $f 2>/dev/null || echo '== not emptied'",
	].join("; ");
	return ["exec", proxy, "sh", "-c", script];
}

const LINE = /^(\d{9,11})\.(\d{3}) ([0-9a-f.:]{3,39}) ([A-Z]{1,16}) (\S{1,1024}) (\d{1,5}) TCP_DENIED[A-Z_]*\/403$/;

/** One line of the log as `{ at, address, method, host, port }`, or null for anything that is not one. */
export function parseRefusal(line) {
	const m = LINE.exec(line);
	return m === null ? null : { at: Number(m[1]) * 1000 + Number(m[2]), address: m[3], method: m[4], host: m[5], port: Number(m[6]) };
}

/** A read's text: `{ recorded, skipped, emptied, lines, unread }`, or null when it is not one. */
export function parseRefusalRead(stdout) {
	const text = String(stdout ?? "");
	const end = text.indexOf("\n");
	const head = /^== pi-dispatch refusals (none|log) (\d+) (\d+)$/.exec(text.slice(0, end));
	if (end === -1 || head === null) return null;
	const rows = text.slice(end + 1).split("\n").filter((row) => row !== "");
	const emptied = rows.at(-1) !== "== not emptied";
	if (!emptied) rows.pop();
	// The first row after a skip is most likely half of one.
	if (Number(head[3]) > 0) rows.shift();
	const lines = rows.map(parseRefusal).filter((row) => row !== null);
	return { recorded: head[1] === "log", skipped: Number(head[3]), emptied, lines, unread: rows.length - lines.length };
}

/**
 * Which job each address is. `open({ bin, network, job, jobId, project, secrets })` as a job's network is made, `{ at(addresses),
 * close() }` for the addresses the proxy is found at there (more than one over a run whose proxy was replaced) and its end.
 * `secrets` is a function, read when the first refusal comes, since a run's credentials are renewed.
 */
export function makeRefusalBook({ now = () => Date.now(), keepMs = BOOK_KEEP_MS } = {}) {
	const entries = new Set();
	const sweep = () => {
		for (const entry of entries) if (entry.to !== null && now() - entry.to > keepMs) entries.delete(entry);
	};
	return {
		open({ bin, network, job, jobId, project = null, secrets = () => [] }) {
			sweep();
			const entry = { bin, network, job, jobId, project, secrets, addresses: new Set(), from: now(), to: null, counted: new Map(), scrub: null, values: [] };
			entries.add(entry);
			return {
				at(addresses) {
					for (const { address } of addresses) entry.addresses.add(address);
				},
				close() {
					entry.to ??= now();
				},
			};
		},
		/** Whether a job of this runtime has run since `since`, so that a read could find anything. */
		ranSince(bin, since) {
			sweep();
			return [...entries].some((entry) => entry.bin === bin && (entry.to === null || entry.to >= since));
		},
		/** The jobs that had this address, and the one the line is of: the only one, or the only one that ran at `at`. */
		of(bin, address, at) {
			const had = [...entries].filter((entry) => entry.bin === bin && entry.addresses.has(address));
			const then = had.length > 1 ? had.filter((entry) => at >= entry.from && at <= (entry.to ?? Infinity)) : had;
			return { had, entry: then.length === 1 ? then[0] : null };
		},
	};
}

/** The automation a job is of, as a row keeps it: its place and its entry's own kind (`matchedEventType`), or a schedule's id, and its skill. Never text a payload chose. */
export function refusalAutomation(job) {
	const trigger = job?.trigger;
	if (trigger === null || typeof trigger !== "object") return null;
	const flow = typeof job.flow === "string" ? job.flow : null;
	if (Number.isSafeInteger(trigger.matched?.index)) return { index: trigger.matched.index, type: matchedEventType(job) ?? null, flow };
	return typeof trigger.id === "string" ? { id: trigger.id, flow } : null;
}

const rowId = (row) => createHash("sha256").update(JSON.stringify([row.host, row.project, row.automation, row.reason])).digest("hex").slice(0, 16);

/**
 * The lines of one read as what to count: `{ rows: [{ row, jobId, at, first }], untied, held }`. `first` is the first time this
 * run is refused so, `untied` the lines that are no job's, and `held` the ones past a job's own `JOB_HOSTS_MAX`. The host in a row
 * went through the secrets of EVERY job that had the address, so a clock that is a little off cannot pick the wrong job's.
 */
export function tieRefusals(lines, { bin, book, everyone, listsOf = () => NO_LISTS }) {
	const rows = [];
	let untied = 0;
	let held = 0;
	for (const line of lines) {
		const { had, entry } = book.of(bin, line.address, line.at);
		if (entry === null) {
			untied += 1;
			continue;
		}
		let host = line.host;
		let hidden = false;
		for (const one of had) {
			// Made again when the run holds another value: a credential renewed after the first refusal is a secret too.
			const values = [...one.secrets()];
			if (one.scrub === null || values.length !== one.values.length || values.some((value, i) => value !== one.values[i])) [one.scrub, one.values] = [makeHostScrub(values), values];
			const answer = one.scrub(host);
			host = answer.host;
			hidden ||= answer.hidden;
		}
		const reason = refusalReasonOf(line, { everyone, lists: listsOf(entry.job) });
		const what = `${reason} ${host}`;
		const minute = Math.floor(line.at / 60_000);
		if (entry.counted.get(what) === minute) continue;
		if (!entry.counted.has(what) && entry.counted.size >= JOB_HOSTS_MAX) {
			held += 1;
			continue;
		}
		const first = !entry.counted.has(what);
		entry.counted.set(what, minute);
		rows.push({ row: { host, ...(hidden && { hidden }), reason, project: entry.project, automation: refusalAutomation(entry.job) }, jobId: entry.jobId, at: line.at, first });
	}
	return { rows, untied, held };
}

/** Each Valkey step's bound: a display never waits long for its store. */
const STORE_MS = 2_000;
const bounded = (promise) =>
	Promise.race([
		promise,
		new Promise((_, reject) => {
			setTimeout(() => reject(new Error("timeout")), STORE_MS).unref?.();
		}),
	]);

/**
 * The counts in Valkey, one hash a UTC day: `r:<id>` the row as JSON, `n:<id>` its count, `f:` and `l:` the first and last
 * instant, `j:` how many runs and `i:` the last of them; `rows` how many rows there are, `more` what is counted and not listed,
 * and `untied` the requests that were no job's. Every write is one atomic command on one field, so workers never overwrite each
 * other, and the 500th row is counted by the server.
 */
export function makeRefusalStore({ redis }) {
	return {
		async record({ rows, untied, held }, at) {
			const keep = async (key) => bounded(redis.expire(key, REFUSAL_KEEP_DAYS * 86_400));
			const keys = new Set();
			for (const { row, jobId, at: when, first } of rows) {
				const key = refusalKeyFor(when);
				keys.add(key);
				const id = rowId(row);
				if ((await bounded(redis.hsetnx(key, `r:${id}`, JSON.stringify(row)))) === 1) {
					if ((await bounded(redis.hincrby(key, "rows", 1))) > DAY_HOSTS_MAX) {
						await bounded(redis.hdel(key, `r:${id}`));
						await bounded(redis.hincrby(key, "rows", -1));
						await bounded(redis.hincrby(key, "more", 1));
						continue;
					}
					await bounded(redis.hsetnx(key, `f:${id}`, String(when)));
				}
				await bounded(redis.hincrby(key, `n:${id}`, 1));
				if (first) await bounded(redis.hincrby(key, `j:${id}`, 1));
				await bounded(redis.hset(key, `l:${id}`, String(when), `i:${id}`, sanitizeJobId(jobId)));
			}
			const today = refusalKeyFor(at);
			if (held > 0) await bounded(redis.hincrby(today, "more", held));
			if (untied > 0) await bounded(redis.hincrby(today, "untied", untied));
			if (held > 0 || untied > 0) keys.add(today);
			for (const key of keys) await keep(key);
		},
	};
}

const int = (value) => (/^\d{1,15}$/.test(String(value ?? "")) ? Number(value) : 0);

/**
 * The last 7 days read back: `{ rows, more, untied, total }`, the rows of one host, project, automation and reason added up over the
 * days, the latest first. `total` is every count together, which is what a reader who may not see a host is given.
 */
export async function readRefusals(redis, { now = () => Date.now() } = {}) {
	const byId = new Map();
	let more = 0;
	let untied = 0;
	for (let day = 0; day < REFUSAL_KEEP_DAYS; day += 1) {
		const hash = (await bounded(redis.hgetall(refusalKeyFor(now() - day * 86_400_000)))) ?? {};
		more += int(hash.more);
		untied += int(hash.untied);
		for (const [field, text] of Object.entries(hash)) {
			if (!/^r:[0-9a-f]{16}$/.test(field)) continue;
			const id = field.slice(2);
			let row;
			try {
				row = JSON.parse(text);
			} catch {
				continue;
			}
			if (typeof row?.host !== "string") continue;
			const kept = byId.get(id) ?? { id, host: row.host, hidden: row.hidden === true, reason: row.reason ?? null, project: row.project ?? null, automation: row.automation ?? null, count: 0, runs: 0, first: null, last: null, lastRun: null };
			const [first, last] = [int(hash[`f:${id}`]) || null, int(hash[`l:${id}`]) || null];
			kept.count += int(hash[`n:${id}`]);
			kept.runs += int(hash[`j:${id}`]);
			if (first !== null && (kept.first === null || first < kept.first)) kept.first = first;
			if (last !== null && (kept.last === null || last > kept.last)) [kept.last, kept.lastRun] = [last, hash[`i:${id}`] ?? null];
			byId.set(id, kept);
		}
	}
	const rows = [...byId.values()].sort((a, b) => (b.last ?? 0) - (a.last ?? 0));
	return { rows, more, untied, total: rows.reduce((sum, row) => sum + row.count, 0) + more };
}

/**
 * What pi-dispatch proposes from them: a host no list allows that `SUGGEST_RUNS` runs of ONE automation were refused at. A
 * proposal and nothing more: a person allows it or does not. Never a host part of which is hidden.
 */
export function refusalSuggestions(rows) {
	return rows.filter((row) => row.reason === "unlisted" && !row.hidden && row.automation !== null && row.runs >= SUGGEST_RUNS).map(({ host, project, automation, runs, last }) => ({ host, project, automation, runs, last }));
}

/**
 * The reader: `{ tick(), stop() }`. `proxies` is `[{ bin, proxy }]`, one a runtime. `everyone()` is `{ allow, block }` as this
 * host's two files say, and `listsOf(job)` the job's own, both read when a refusal is judged. It says a thing once: a log that is
 * not there (`egress_refusals_not_recorded`), one that did not answer, one it cannot empty, a store that did not take it.
 */
export function makeRefusalReader({ proxies, book, store, everyone, listsOf, spawnFn = nodeSpawn, run = runWithInput, log = () => {}, now = () => Date.now(), timers = { setInterval, clearInterval }, everyMs = REFUSAL_READ_MS }) {
	const states = proxies.map(({ bin, proxy }) => ({ bin, proxy, readAt: 0, inFlight: false, said: null }));
	const say = (state, event, fields) => {
		if (state.said === event) return;
		state.said = event;
		if (event !== null) log(event, { proxy: state.proxy, ...fields });
	};
	const readOne = async (state) => {
		if (state.inFlight || !book.ranSince(state.bin, state.readAt)) return;
		state.inFlight = true;
		const began = now();
		try {
			const answer = await run(spawnFn, state.bin, readRefusalsArgs(state.proxy), "", { timeoutMs: REFUSAL_READ_TIMEOUT_MS, maxStdout: REFUSAL_READ_BYTES + 4096 });
			const read = answer.code === 0 ? parseRefusalRead(answer.stdout) : null;
			// Not answered: `readAt` stays, so the next tick asks again.
			if (read === null) return say(state, "egress_refusals_unread");
			state.readAt = began;
			if (!read.recorded) return say(state, "egress_refusals_not_recorded");
			say(state, read.emptied ? null : "egress_refusals_not_emptied");
			if (read.skipped > 0) log("egress_refusals_skipped", { proxy: state.proxy, bytes: read.skipped });
			if (read.lines.length === 0) return;
			let lists = { allow: [], block: [] };
			try {
				lists = everyone();
			} catch {
				// unreadable: every host then reads as one no list allows, which offers what a person may do about it
			}
			await store.record(tieRefusals(read.lines, { bin: state.bin, book, everyone: lists, listsOf }), now());
		} catch {
			say(state, "egress_refusals_unsaved");
		} finally {
			state.inFlight = false;
		}
	};
	const tick = () => Promise.all(states.map(readOne));
	const timer = timers.setInterval(tick, everyMs);
	timer?.unref?.();
	return { tick, stop: () => timers.clearInterval(timer) };
}

/**
 * What `run-container.mjs` is handed (`jobEgress`): the job's own lists as the files are now, whether the proxy holds lists, and the
 * book's page for the job. `projects()` is the live projects, `triggerEgress(job)` the live automation's hosts
 * (triggers-file.mjs `makeTriggerEgress`), `heldBy({ spawnFn, bin, proxy })` the proof (egress-held.mjs), `projectOf(job)` its id.
 */
export function makeJobEgress({ projects, triggerEgress, heldBy, book, projectOf = () => null, run = runWithInput }) {
	return {
		listsOf(job, before = NO_LISTS) {
			const automation = triggerEgress(job);
			// A triggers file caught mid-edit takes nothing from a job that runs: what it has of it stays until the file reads again.
			const lists = jobListsOf(job, { projects: projects(), triggerAllow: automation.ok ? automation.allow : (before.triggerAllow ?? []) });
			return hasLists(lists) ? { ...lists, triggerAllow: automation.ok ? automation.allow : (before.triggerAllow ?? []) } : NO_LISTS;
		},
		held: heldBy,
		opened({ spawnFn = nodeSpawn, bin, proxy, network, job, jobId, secrets, addresses = [] }) {
			const page = book.open({ bin, network, job, jobId, project: projectOf(job), secrets });
			page.at(addresses);
			// A job with no grant had its proxy's address read by nobody. Asked beside the start, never before it.
			if (addresses.length === 0) {
				run(spawnFn, bin, ["inspect", PROXY_NETWORKS_FORMAT, proxy], "", { timeoutMs: REFUSAL_READ_TIMEOUT_MS }).then(
					(answer) => answer.code === 0 && page.at(proxyAddressesOn(answer.stdout, network)),
					() => {},
				);
			}
			return page;
		},
	};
}
