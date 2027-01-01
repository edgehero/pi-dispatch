/**
 * What the egress proxy refused, and whose job asked (issue #1416, REQ-EGRESS-ALLOWLIST, INT-EGRESS-REFUSALS-KEY). A job behind
 * the policy that asks for a host no list allows gets a 403, and until now the only trace was the agent's own words.
 *
 * WHERE IT COMES FROM. The proxy writes one line per refusal to a log on a tmpfs of its own (`REFUSAL_LOG_PATH`, 8 MB, gone with
 * the container). This worker reads what is new every 10 seconds with one command in the proxy. The next read says what this one
 * brought here, and only that is then emptied, without telling squid (a hole punched in the file): a read that was cut short is
 * read again, and the log never fills on a host that reads it.
 * Not a byte of it is asked for while no job has run since the last read, and one read is out at a time, killed at its bound, so
 * a runtime that does not answer never holds the worker up.
 *
 * WHOSE IT IS. A host may be kept only when the job that asked is CERTAIN and that job's secrets were at hand to take out of it.
 * A line names the proxy's own address on the network the request came in on, and when the request began. A network is one
 * job's alone, but its addresses are given out again as soon as it is gone (measured: 190 ms later), so the address alone is
 * never enough, however few jobs are known: a job of this worker's life before a restart, a resident or a shell may have had it.
 * It is certain only for a request that began after this worker saw the proxy at that address for that job, `START_MARGIN_MS`
 * later, and before the job's end. Every other line is `untied`: counted, and its host neither kept nor logged.
 *
 * THE CLOCKS. The line's time is the proxy's clock, a job's times are this worker's. Each read brings the proxy's own time, and
 * a line's time here is a span as wide as that read took, all of which has to be the job's. A clock that was set in between
 * (`STEP_MS`) takes the certainty with it: the proxy's, seen against its time since boot, unties the whole read, and this worker's,
 * seen against its monotonic clock, starts every job's time again. The first read of a log has nothing to compare with and is untied too.
 *
 * WHAT IS KEPT. A host with the job's secrets taken out (egress-refusal-scrub.mjs) BEFORE anything stores or logs it, its reason,
 * the job's project and automation, and when. Counted once a minute per host and job, so a job in a loop costs one write a
 * minute; at most `JOB_HOSTS_MAX` hosts of one job and `DAY_HOSTS_MAX` rows a day are listed, and the rest are counted. Kept
 * for 7 days in Valkey. A host is what an agent asked for, so only operators read one: every other reader gets counts.
 *
 * WHAT WAS REACHED (issue #1876). A job whose project has any site on reaches hosts no list names, and the proxy writes those down in a
 * log of its own (`REACHED_LOG_PATH`). It is read, tied to a job, freed of secrets, bounded and kept by the same code under keys of its
 * own, for the same people: a name can carry what a job sends out. It is read only while such a job runs or has just ended. A
 * connection's line comes when it closes, with the time it began.
 *
 * Derived and advisory: losing it loses a page's history and no decision.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { agentHosts, agentReportsTo } from "./agent-trial-record.mjs";
import { hasAnySite, hasLists, jobListsOf, NO_LISTS, refusalReasonOf } from "./egress-lists.mjs";
import { REACHED_LOG_PATH, REFUSAL_LOG_PATH } from "./egress-proxy-state.mjs";
import { makeHostScrub } from "./egress-refusal-scrub.mjs";
import { PROXY_NETWORKS_FORMAT, proxyAddressesOn, runWithInput } from "./endpoint-grants.mjs";
import { sanitizeJobId } from "./run-history.mjs";
import { matchedEventType } from "./trigger-identity.mjs";

export const REFUSAL_KEY_PREFIX = "egress:refused:";
/** What one run was refused: a row's id each, and when last. The rows stand in the day's hash. */
export const refusalRunKeyFor = (jobId) => `${REFUSAL_KEY_PREFIX}run:${sanitizeJobId(jobId)}`;
/** One UTC day's key. */
export const refusalKeyFor = (at) => `${REFUSAL_KEY_PREFIX}${new Date(at).toISOString().slice(0, 10)}`;
/** One UTC day of what was reached under any site (issue #1876). */
export const REACHED_KEY_PREFIX = "egress:reached:";
export const reachedKeyFor = (at) => `${REACHED_KEY_PREFIX}${new Date(at).toISOString().slice(0, 10)}`;
export const REFUSAL_KEEP_DAYS = 7;
export const REFUSAL_READ_MS = 10_000;
/** The bound on one read's command. */
export const REFUSAL_READ_TIMEOUT_MS = 8_000;
/** The most of the log one read takes; what is past it is skipped and said. */
export const REFUSAL_READ_BYTES = 2 * 1024 * 1024;
export const DAY_HOSTS_MAX = 500;
export const JOB_HOSTS_MAX = 100;
/** How long a request after the proxy was seen at an address is still nobody's: what squid took over from the job before (measured: under 100 ms). */
export const START_MARGIN_MS = 1_000;
/** A clock that moved more than this against one that only runs forward was set. */
export const STEP_MS = 500;
/** How long a job that ended is still known: two reads, and the time one may take. */
export const BOOK_KEEP_MS = 60_000;
/** Runs of one automation refused at the same host before pi-dispatch proposes to allow it. */
export const SUGGEST_RUNS = 3;

const HEAD = "== pi-dispatch refusals ";

const PLACE_ID = /^[0-9a-f-]{36}$/;
const isPlace = (place) => PLACE_ID.test(place?.id ?? "") && [place.end, place.boot].every((n) => Number.isSafeInteger(n) && n >= 0);

/**
 * The read's argv. `confirm` is the `place` an earlier read answered and this worker has read whole: up to there the log is emptied,
 * and nothing else ever is. The place is kept beside the log as `<id> <offset> <boot>`: the id is made with it, so what one container's log
 * confirmed says nothing of the next one's, and `boot` is the instant the machine started by the proxy's clock, as it was at the
 * read that is confirmed. A worker that restarts goes on at the place. One read at a time, under a lock: a client that was killed
 * leaves its command running. First line: how much is new, how much of that is skipped, whether the emptying worked, the place, the
 * proxy's time, and `boot` now and before (0 for none).
 */
export function readRefusalsArgs(proxy, confirm = null, path = REFUSAL_LOG_PATH) {
	const done = isPlace(confirm) ? confirm : null;
	const script = [
		`f=${path}; p=${path}.read`,
		`if [ ! -f $f ]; then echo '${HEAD}none'; exit 0; fi`,
		"exec 9>$p.lock && flock -w 5 9 || exit 1",
		"i=; o=; b=; if [ -f $p ]; then read -r i o b < $p; fi",
		'case "$i" in *[!0-9a-f-]*) i=;; esac; case "$o$b" in *[!0-9]*) i=;; esac; [ -n "$o" ] && [ -n "$b" ] || i=',
		// `%s%N | cut`, never `%s%3N`: the `date` of Ubuntu 26.04 (uutils 0.10.0) says 285 for the milliseconds of .028, which reads as a clock that was set.
		"s=$(stat -c %s $f) && t=$(date +%s%N | cut -c1-13) && u=$(cut -d' ' -f1 /proc/uptime) || exit 1",
		"c=$((t-${u%.*}${u#*.}0)); e=1",
		"keep() { echo \"$i $o $b\" > $p.new && mv $p.new $p; }",
		'if [ -z "$i" ] || [ $s -lt $o ]; then i=$(cat /proc/sys/kernel/random/uuid) || exit 1; o=0; b=0; keep || exit 1; fi',
		...(done === null ? [] : [`if [ "$i" = ${done.id} ] && [ ${done.end} -ge $o ] && [ ${done.end} -le $s ]; then o=${done.end}; b=${done.boot}; keep || exit 1; [ $o -eq 0 ] || fallocate -p -o 0 -l $o $f 2>/dev/null || e=0; fi`]),
		"n=$((s-o)); k=0",
		`[ $n -gt ${REFUSAL_READ_BYTES} ] && k=$((n-${REFUSAL_READ_BYTES}))`,
		`echo "${HEAD}log $n $k $e $i $s $t $c $b"`,
		"[ $n -eq 0 ] && exit 0",
		"tail -c +$((o+k+1)) $f | head -c $((n-k))",
	].join("; ");
	return ["exec", proxy, "sh", "-c", script];
}

const LINE = /^(\d{9,11})\.(\d{3}) ([0-9a-f.:]{3,39}) ([A-Z]{1,16}) (\S{1,1024}) (\d{1,5}) TCP_DENIED[A-Z_]*\/403$/;

const REACHED_LINE = /^(\d{9,11})\.(\d{3}) ([0-9a-f.:]{3,39}) ([A-Z]{1,16}) (\S{1,1024}) (\d{1,5}) ([A-Z_]{1,40})\/(\d{3})$/;
/**
 * One line of the other log (issue #1876): `{ at, address, method, host, port }` where the request reached its host, `false` where it did
 * not (refused, which the first log has, or the proxy's own 5xx for a name that is not there), or null for no such line.
 */
export function parseReached(line) {
	const m = REACHED_LINE.exec(line);
	if (m === null) return null;
	return m[7].startsWith("TCP_DENIED") || /^[05]/.test(m[8]) ? false : { at: Number(m[1]) * 1000 + Number(m[2]), address: m[3], method: m[4], host: m[5], port: Number(m[6]) };
}

/** One line of the log as `{ at, address, method, host, port }`, `at` when the request began by the proxy's clock, or null for anything that is not one. */
export function parseRefusal(line) {
	const m = LINE.exec(line);
	return m === null ? null : { at: Number(m[1]) * 1000 + Number(m[2]), address: m[3], method: m[4], host: m[5], port: Number(m[6]) };
}

const READ_HEAD = /^== pi-dispatch refusals log (\d{1,15}) (\d{1,15}) ([01]) ([0-9a-f-]{36}) (\d{1,15}) (\d{13}) (\d{1,14}) (\d{1,14})$/;

/**
 * A read's text, or null when it is not one: `{ recorded, skipped, emptied, lines, unread, place, at, steady }`. `place` is what the next
 * read confirms, `at` the proxy's own time, and `steady` whether its clock ran on unset since the read before.
 */
export function parseRefusalRead(stdout, parse = parseRefusal) {
	const text = String(stdout ?? "");
	const end = text.indexOf("\n");
	if (end === -1) return null;
	const first = text.slice(0, end);
	if (first === `${HEAD}none`) return { recorded: false, skipped: 0, emptied: true, lines: [], unread: 0, place: null, at: null, steady: false };
	const head = READ_HEAD.exec(first);
	if (head === null) return null;
	const [fresh, skipped, emptied, , size, at, boot, before] = head.slice(1).map(Number);
	const body = text.slice(end + 1);
	// A command that ended early brought less than it said: nothing of it is confirmed, and it is read again.
	if (Buffer.byteLength(body) < fresh - skipped) return null;
	const rows = body.split("\n").filter((row) => row !== "");
	// The first row after a skip is most likely half of one.
	if (skipped > 0) rows.shift();
	const read = rows.map(parse).filter((row) => row !== null);
	return { recorded: true, skipped, emptied: emptied === 1, lines: read.filter(Boolean), unread: rows.length - read.length, place: { id: head[4], end: size, boot }, at, steady: before > 0 && Math.abs(boot - before) <= STEP_MS };
}

/**
 * Which job each address is. `open({ bin, network, job, jobId, project, mark, secrets })` as a job's network is made, `{ at(addresses),
 * close() }` for the addresses the proxy is found at there (more than one over a run whose proxy was replaced) and its end, which is
 * before the network goes. An address is the job's from the moment it is told, never from the job's start. `secrets` is a function,
 * read when a refusal comes, since a run's credentials are renewed. `mark` is its automation's (`automationMark`) as the job starts, or
 * null where that is not certain. `mono` is a clock that only runs forward. `anySite` (issue #1876) is whether the job may reach any public
 * site, which its page's `anySite(on)` changes while it runs; `onAnySite(bin)` is told when a job first may.
 */
export function makeRefusalBook({ now = () => Date.now(), mono = now, keepMs = BOOK_KEEP_MS, onAnySite = () => {} } = {}) {
	const entries = new Set();
	let ahead = now() - mono();
	let era = 0;
	const look = () => {
		const is = now() - mono();
		if (Math.abs(is - ahead) > STEP_MS) {
			// Set, or the machine slept: no time noted before can be compared with one after.
			era += 1;
			for (const entry of entries) {
				if (entry.to !== null) entries.delete(entry);
				else for (const address of entry.addresses.keys()) entry.addresses.set(address, now());
			}
		}
		ahead = is;
		for (const entry of entries) if (entry.to !== null && now() - entry.to > keepMs) entries.delete(entry);
	};
	return {
		open({ bin, network, job, jobId, project = null, mark = null, relayed = [], secrets = () => [], anySite = false }) {
			look();
			const entry = { bin, network, job, jobId, project, mark, relayed, secrets, addresses: new Map(), to: null, counted: new Map(), reached: new Map(), scrub: null, values: [], any: null };
			entries.add(entry);
			const open = (on) => {
				if (on && entry.any === null) onAnySite(bin);
				if (on) entry.any = { from: now(), to: null };
				else if (entry.any !== null) entry.any.to ??= now();
			};
			if (anySite) open(true);
			return {
				anySite(on) {
					look();
					open(on);
				},
				at(addresses) {
					look();
					for (const { address } of addresses) if (!entry.addresses.has(address)) entry.addresses.set(address, now());
				},
				close() {
					look();
					entry.to ??= now();
				},
			};
		},
		/** Changes when this worker's clock was set, or its machine slept. */
		era() {
			look();
			return era;
		},
		/** Whether a job of this runtime has run since `since`, so that a read could find anything. */
		ranSince(bin, since) {
			look();
			return [...entries].some((entry) => entry.bin === bin && (entry.to === null || entry.to >= since));
		},
		/** The same of the jobs that may reach any site, or could: a connection opened then is written down when it closes. */
		anySince(bin, since) {
			look();
			return [...entries].some((entry) => entry.bin === bin && entry.any !== null && (entry.to === null || entry.to >= since));
		},
		/**
		 * The jobs known at this address (`had`), and the one a request is of that began between `first` and `last` by this worker's clock: the
		 * only one whose time holds that whole span, or null. One job known is no proof: another may have had the address before.
		 */
		of(bin, address, { first, last }) {
			const had = [...entries].filter((entry) => entry.bin === bin && entry.addresses.has(address));
			const then = had.filter((entry) => first >= entry.addresses.get(address) + START_MARGIN_MS && last <= (entry.to ?? Infinity));
			return { had, entry: then.length === 1 ? then[0] : null };
		},
	};
}

/** A host with the secrets of every job in `had` taken out, `{ host, hidden }`, or null where one's secrets are not at hand. */
function scrubbed(name, had) {
	let host = name;
	let hidden = false;
	for (const one of had) {
		let values;
		try {
			values = [...one.secrets()];
		} catch {
			return null;
		}
		// Made again when the run holds another value: a credential renewed after the first refusal is a secret too.
		if (one.scrub === null || values.length !== one.values.length || values.some((value, i) => value !== one.values[i])) [one.scrub, one.values] = [makeHostScrub(values), values];
		const answer = one.scrub(host);
		host = answer.host;
		hidden ||= answer.hidden;
	}
	return { host, hidden };
}

/**
 * The automation a job is of, as a row keeps it: a schedule's id, or its entry's `mark` with its kind of event (`matchedEventType`), and
 * its skill. THE PLACE IS NO IDENTITY: a row added or deleted above gives it to another automation, whose list an Allow would then open.
 * So the place is kept only where there is no mark, for the page to say that which automation it was is not known. Never text a
 * payload chose.
 */
export function refusalAutomation(job, mark = null) {
	const trigger = job?.trigger;
	if (trigger === null || typeof trigger !== "object") return null;
	const flow = typeof job.flow === "string" ? job.flow : null;
	if (Number.isSafeInteger(trigger.matched?.index)) return { ...(mark === null ? { index: trigger.matched.index } : { mark }), type: matchedEventType(job) ?? null, flow };
	return typeof trigger.id === "string" ? { id: trigger.id, flow } : null;
}

/** Whether a row says for certain which automation it is of. */
export const automationCertain = (automation) => typeof automation?.mark === "string" || typeof automation?.id === "string";

const rowId = (row) => createHash("sha256").update(JSON.stringify([row.host, row.project, row.automation, row.reason])).digest("hex").slice(0, 16);

/**
 * The lines of one read as what to count: `{ rows: [{ row, jobId, at, first }], untied, held }`. `first` is the first time this
 * run is refused so, `untied` the lines that are no certain job's, and `held` the ones past a job's own `JOB_HOSTS_MAX`. `clock` is
 * `{ at, began, ended }`: the proxy's time, and this worker's before and after the read, or null where a clock was set in between, which
 * unties every line. The host in a row went through the secrets of EVERY job known at the address.
 */
export function tieRefusals(lines, { bin, book, clock, everyone, listsOf = () => NO_LISTS }) {
	const rows = [];
	let untied = 0;
	let held = 0;
	for (const line of lines) {
		const at = clock ? { first: line.at - clock.at + clock.began, last: line.at - clock.at + clock.ended } : null;
		const { had, entry } = at === null ? { had: [], entry: null } : book.of(bin, line.address, at);
		const clean = entry === null ? null : scrubbed(line.host, had);
		if (clean === null) {
			untied += 1;
			continue;
		}
		const { host, hidden } = clean;
		const reason = refusalReasonOf(line, { everyone, lists: listsOf(entry.job), relayed: entry.relayed, anySite: entry.any !== null && at.first >= entry.any.from && (entry.any.to === null || at.first <= entry.any.to) });
		// Issue #1843: what another agent reports about itself is shut on purpose and costs the job nothing, so nobody is asked to allow it.
		if (reason === "unlisted" && agentReportsTo(entry.job?.agent).includes(host)) continue;
		const what = `${reason} ${host}`;
		const minute = Math.floor(line.at / 60_000);
		if (entry.counted.get(what) === minute) continue;
		if (!entry.counted.has(what) && entry.counted.size >= JOB_HOSTS_MAX) {
			held += 1;
			continue;
		}
		const first = !entry.counted.has(what);
		entry.counted.set(what, minute);
		rows.push({ row: { host, ...(hidden && { hidden }), reason, project: entry.project, automation: refusalAutomation(entry.job, entry.mark) }, jobId: entry.jobId, at: line.at, first });
	}
	return { rows, untied, held };
}

/**
 * The same for what was reached (issue #1876). A row's `reason` is `any-site`, and a host that a list opens by now is counted still: no list
 * named it when it was asked for. A line that is no certain job's is only counted.
 */
export function tieReached(lines, { bin, book, clock }) {
	const rows = [];
	let untied = 0;
	let held = 0;
	for (const line of lines) {
		const at = clock ? { first: line.at - clock.at + clock.began, last: line.at - clock.at + clock.ended } : null;
		const { had, entry } = at === null ? { had: [], entry: null } : book.of(bin, line.address, at);
		const clean = entry === null ? null : scrubbed(line.host, had);
		if (clean === null) {
			untied += 1;
			continue;
		}
		const minute = Math.floor(line.at / 60_000);
		const last = entry.reached.get(clean.host);
		if (last === minute) continue;
		if (last === undefined && entry.reached.size >= JOB_HOSTS_MAX) {
			held += 1;
			continue;
		}
		entry.reached.set(clean.host, minute);
		rows.push({ row: { host: clean.host, ...(clean.hidden && { hidden: true }), reason: "any-site", project: entry.project, automation: refusalAutomation(entry.job, entry.mark) }, jobId: entry.jobId, at: line.at, first: last === undefined });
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
 * instant, `j:` how many runs and `i:` the last of them, `m:<id>:<machine>` when `host`'s proxy refused it last; `rows` how many rows there are, `more` what is counted and not listed,
 * and `untied` the requests that were no job's. Every write is one atomic command on one field, so workers never overwrite each
 * other, and the 500th row is counted by the server. `keyFor` is the day's key, and `runKeyFor` a run's, null where none is kept.
 */
export function makeRefusalStore({ redis, host = null, keyFor = refusalKeyFor, runKeyFor = refusalRunKeyFor }) {
	return {
		async record({ rows, untied, held }, at) {
			const keep = async (key) => bounded(redis.expire(key, REFUSAL_KEEP_DAYS * 86_400));
			const keys = new Set();
			for (const { row, jobId, at: when, first } of rows) {
				const key = keyFor(when);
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
				await bounded(redis.hset(key, `l:${id}`, String(when), `i:${id}`, sanitizeJobId(jobId), ...(host === null ? [] : [`m:${id}:${host}`, String(when)])));
				if (runKeyFor === null) continue;
				const run = runKeyFor(jobId);
				await bounded(redis.hset(run, id, String(when)));
				// Issue #1745: how often, which a To do of its task says.
				await bounded(redis.hincrby(run, `n:${id}`, 1));
				keys.add(run);
			}
			const today = keyFor(at);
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
export async function readRefusals(redis, { now = () => Date.now(), keyFor = refusalKeyFor } = {}) {
	const byId = new Map();
	let more = 0;
	let untied = 0;
	for (let day = 0; day < REFUSAL_KEEP_DAYS; day += 1) {
		const hash = (await bounded(redis.hgetall(keyFor(now() - day * 86_400_000)))) ?? {};
		more += int(hash.more);
		untied += int(hash.untied);
		const rowsOf = [];
		const machinesOf = new Map();
		// One pass: a day holds 500 rows and a field a machine for each, and the console's process waits for this.
		for (const [field, text] of Object.entries(hash)) {
			if (/^r:[0-9a-f]{16}$/.test(field)) rowsOf.push([field.slice(2), text]);
			else if (/^m:[0-9a-f]{16}:/.test(field)) machinesOf.set(field.slice(2, 18), [...(machinesOf.get(field.slice(2, 18)) ?? []), field.slice(19)]);
		}
		for (const [id, text] of rowsOf) {
			let row;
			try {
				row = JSON.parse(text);
			} catch {
				continue;
			}
			if (typeof row?.host !== "string") continue;
			const kept = byId.get(id) ?? { id, host: row.host, hidden: row.hidden === true, reason: row.reason ?? null, project: row.project ?? null, automation: row.automation ?? null, count: 0, runs: 0, first: null, last: null, lastRun: null, machines: [] };
			const [first, last] = [int(hash[`f:${id}`]) || null, int(hash[`l:${id}`]) || null];
			kept.count += int(hash[`n:${id}`]);
			kept.runs += int(hash[`j:${id}`]);
			if (first !== null && (kept.first === null || first < kept.first)) kept.first = first;
			if (last !== null && (kept.last === null || last > kept.last)) [kept.last, kept.lastRun] = [last, hash[`i:${id}`] ?? null];
			for (const machine of machinesOf.get(id) ?? []) if (!kept.machines.includes(machine)) kept.machines.push(machine);
			byId.set(id, kept);
		}
	}
	const rows = [...byId.values()].sort((a, b) => (b.last ?? 0) - (a.last ?? 0));
	return { rows, more, untied, total: rows.reduce((sum, row) => sum + row.count, 0) + more };
}

/**
 * What one run was refused, off the same read (`got`): its rows with when it was refused each last and how often (`count`, null for a run of before that was kept), the latest first. A request that was no
 * certain run's is in no run's list.
 */
export async function readRunRefusals(redis, jobId, got) {
	const own = (await bounded(redis.hgetall(refusalRunKeyFor(jobId)))) ?? {};
	return got.rows.filter((row) => Object.hasOwn(own, row.id)).map(({ id, host, hidden, reason, project, automation }) => ({ id, host, hidden, reason, project, automation, last: int(own[id]) || null, count: int(own[`n:${id}`]) || null })).sort((a, b) => (b.last ?? 0) - (a.last ?? 0));
}

/**
 * What pi-dispatch proposes from them: a host no list allows that `SUGGEST_RUNS` runs of ONE automation were refused at. A
 * proposal and nothing more: a person allows it or does not. Never a host part of which is hidden, and never for an automation
 * the row does not name for certain (`automationCertain`).
 */
export function refusalSuggestions(rows) {
	return rows.filter((row) => row.reason === "unlisted" && !row.hidden && automationCertain(row.automation) && row.runs >= SUGGEST_RUNS).map(({ host, project, automation, runs, last }) => ({ host, project, automation, runs, last }));
}

/** What a reader reads: which log, how a line is read and tied, and while which jobs run. */
const REFUSED_KIND = Object.freeze({ path: REFUSAL_LOG_PATH, parse: parseRefusal, tie: tieRefusals, event: "egress_refusals", asked: (book, state) => book.ranSince(state.bin, state.readAt) });
export const REACHED_KIND = Object.freeze({ path: REACHED_LOG_PATH, parse: parseReached, tie: tieReached, event: "egress_reached", asked: (book, state) => book.anySince(state.bin, state.readAt) });

/**
 * The reader: `{ tick(), settle(), stop() }`. `proxies` is `[{ bin, proxy }]`, one a runtime. `everyone()` is `{ allow, block }` as this
 * host's two files say, and `listsOf(job)` the job's own, both read when a refusal is judged. It says a thing once: a log that is
 * not there (`egress_refusals_not_recorded`), one that did not answer, one it cannot empty, a store that did not take it.
 */
export function makeRefusalReader({ proxies, book, store, everyone, listsOf, spawnFn = nodeSpawn, run = runWithInput, log = () => {}, now = () => Date.now(), timers = { setInterval, clearInterval }, everyMs = REFUSAL_READ_MS, kind = REFUSED_KIND }) {
	const states = proxies.map(({ bin, proxy }) => ({ bin, proxy, readAt: 0, inFlight: false, reading: null, said: null, place: null }));
	const say = (state, event, fields) => {
		if (state.said === event) return;
		state.said = event;
		if (event !== null) log(event, { proxy: state.proxy, ...fields });
	};
	const readOne = async (state) => {
		if (state.inFlight || !kind.asked(book, state)) return;
		state.inFlight = true;
		const era = book.era();
		const began = now();
		try {
			const answer = await run(spawnFn, state.bin, readRefusalsArgs(state.proxy, state.place, kind.path), "", { timeoutMs: REFUSAL_READ_TIMEOUT_MS, maxStdout: REFUSAL_READ_BYTES + 4096 });
			const read = answer.code === 0 ? parseRefusalRead(answer.stdout, kind.parse) : null;
			// Not answered: `readAt` stays, so the next tick asks again.
			if (read === null) return say(state, `${kind.event}_unread`);
			const ended = now();
			state.readAt = began;
			state.place = read.place;
			if (!read.recorded) return say(state, `${kind.event}_not_recorded`);
			say(state, read.emptied ? null : `${kind.event}_not_emptied`);
			if (read.skipped > 0) log(`${kind.event}_skipped`, { proxy: state.proxy, bytes: read.skipped });
			if (read.lines.length === 0) return;
			let lists = { allow: [], block: [] };
			try {
				lists = everyone();
			} catch {
				// unreadable: every host then reads as one no list allows, which offers what a person may do about it
			}
			await store.record(kind.tie(read.lines, { bin: state.bin, book, clock: read.steady && book.era() === era ? { at: read.at, began, ended } : null, everyone: lists, listsOf }), now());
		} catch {
			say(state, `${kind.event}_unsaved`);
		} finally {
			state.inFlight = false;
		}
	};
	const tick = () => Promise.all(states.map((state) => (state.inFlight ? undefined : (state.reading = readOne(state)))));
	// Issue #1745: what was refused until now is counted: a read under way began before, so one more follows it.
	const settle = async () => {
		await Promise.all(states.map((state) => state.reading));
		await tick();
	};
	const timer = timers.setInterval(tick, everyMs);
	timer?.unref?.();
	return { tick, settle, stop: () => timers.clearInterval(timer) };
}

/**
 * What `run-container.mjs` is handed (`jobEgress`): the job's own lists as the files are now, whether the proxy holds lists, and the
 * book's page for the job. `projects()` is the live projects, `triggerEgress(job)` the live automation's hosts
 * and its mark (triggers-file.mjs `makeTriggerEgress`), `heldBy({ spawnFn, bin, proxy })` the proof (egress-held.mjs), `projectOf(job)` its id, and
 * `helperOld()` what the preflight asks (egress.mjs).
 */
export function makeJobEgress({ projects, triggerEgress, heldBy, book, projectOf = () => null, helperOld = () => false, run = runWithInput }) {
	return {
		listsOf(job, before = NO_LISTS) {
			const automation = triggerEgress(job);
			// A triggers file caught mid-edit takes nothing from a job that runs: what it has of it stays until the file reads again.
			const triggerAllow = automation.ok ? automation.allow : (before.triggerAllow ?? []);
			// Issue #1843: and what its agent needs to reach its maker, for this job alone. What everyone or its project blocks stays shut to it too.
			const lists = jobListsOf(job, { projects: projects(), triggerAllow: [...triggerAllow, ...agentHosts(job?.agent)] });
			return hasLists(lists) || hasAnySite(lists) ? { ...lists, triggerAllow } : NO_LISTS;
		},
		held: heldBy,
		helperOld,
		opened({ spawnFn = nodeSpawn, bin, proxy, network, job, jobId, secrets, addresses = [], relayed = [], anySite = false }) {
			const page = book.open({ bin, network, job, jobId, project: projectOf(job), mark: triggerEgress(job).mark ?? null, relayed, secrets, anySite });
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
