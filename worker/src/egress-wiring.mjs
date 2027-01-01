/**
 * The worker's side of issue #1416 in one place, for start.mjs: this host's lists, the proof that its proxies hold them, and the
 * reader of what they refused (REQ-EGRESS-ALLOWLIST). Every file is read when it is asked about, so an edit needs no restart.
 */
import { readFileSync as fsReadFileSync, statSync as fsStatSync } from "node:fs";
import { join } from "node:path";
import { makeEveryoneLists } from "./egress-everyone.mjs";
import { proxyHoldsLists } from "./egress-held.mjs";
import { hasAnySite, hasLists, listProjectIdOf } from "./egress-lists.mjs";
import { egressListed, egressNameProblem } from "./egress-names.mjs";
import { BLOCKLIST_NAME, GRANT_HELPER_NAME, PRIVATE_DIR_NAME } from "./egress-proxy-state.mjs";
import { makeJobEgress, makeRefusalBook, makeRefusalReader, makeRefusalStore, REACHED_KIND, reachedKeyFor } from "./egress-refusals.mjs";
import { DEFAULT_EGRESS_PROXY } from "./egress.mjs";
import { anySiteField, heldField } from "./host-registry.mjs";
import { parseAllowlist } from "./egress-allowlist.mjs";
import { makeTriggerEgress } from "./triggers-file.mjs";

/** How often the proof is asked for the machine's own line when no job asked. */
export const HELD_EVERY_MS = 300_000;
/**
 * `makeEgressWiring({ dir, armed, proxy, bins, projects, triggersPath, redis, log })`:
 *
 *   jobEgress          what `run-container.mjs` takes; its `helperOld()` says whether this folder's grant helper is one from before
 *                      the lists, which the preflight then asks the proxy about
 *   listsNeeded(job)   whether any list has to hold for the job: its own, or a block of everyone's. A blocklist that cannot be read
 *                      (a folder Docker made in its place, say) stops no job that has no list of its own: `field()` and doctor say it
 *   allowlist(job), blocklist(job)   every level together, an allow a block takes away whole left out, for the venue that writes a
 *                      policy of its own (openshell) and the checks before a job is started
 *   field()            the registry's `egressLists`
 *   anySiteField()     its `egressAnySite` (issue #1876): which of these proxies can hold a job with any site to the public internet
 *   anySite(job)       whether the job's project has any site on and the proxy of the job's own venue (`venueOf`) can give it, as far as is known
 *   siteOpen(job)      the same for the checks before a job is started: `(host) => boolean` for a public name nobody blocks, or null for a job with no any site.
 *                      With `{ proved: true }` as if its proxy had said so, to tell what only the proxy's silence refuses
 *   proveAnySite(job)  asks the job's own proxy again where its project has any site on and the last answer did not say it can give it: none was asked
 *                      yet, or one look did not reach it. So a check that refuses a job for a closed site asks first. Never throws. True where that look got no
 *                      answer either, so that a refusal for a closed site is not final
 *   everyoneOps(o)     the host operation that changes everyone's lists here, `o` its `{ host, lock }`
 *   start()            begins the reads and answers `{ close() }`; what is refused is counted under `host`, this machine's name
 */
export function makeEgressWiring({ dir, armed, proxy = DEFAULT_EGRESS_PROXY, bins = [], projects, triggersPath, redis = null, host = null, log = () => {}, now = () => Date.now(), mono = () => performance.now(), readFileSync = fsReadFileSync, statSync = fsStatSync, held = proxyHoldsLists, venueOf = () => "local", timers = { setInterval, clearInterval }, spawnFn }) {
	const read = (name) => {
		try {
			return readFileSync(join(dir, name), "utf8");
		} catch (error) {
			if (error?.code === "ENOENT") return null;
			throw error;
		}
	};
	/** Everyone's blocks, or null where the file cannot be read. */
	const everyoneBlocks = () => {
		try {
			return parseAllowlist(read(BLOCKLIST_NAME));
		} catch {
			return null;
		}
	};
	const everyoneAllows = () => parseAllowlist(read("egress-allowlist.conf"));
	const blocklist = (job) => {
		const [blocks, lists] = [everyoneBlocks(), jobEgress.listsOf(job)];
		// A job with a list of its own never starts unheld; every other job starts as if the file blocked nothing.
		if (blocks === null && hasLists(lists)) throw new Error(`${BLOCKLIST_NAME} cannot be read, and this job has hosts of its own to allow or block`);
		return [...(blocks ?? []), ...lists.block];
	};
	const states = new Map();
	// A proof that was out as the worker closed is written by nobody.
	let closed = false;
	const heldBy = async (ask) => {
		let blocklist = null;
		let changedAt = null;
		let unreadable = false;
		try {
			blocklist = read(BLOCKLIST_NAME);
			if (blocklist !== null) changedAt = statSync(join(dir, BLOCKLIST_NAME)).mtimeMs;
		} catch {
			// not proved, which refuses a job that has a list of its own
			unreadable = true;
		}
		const answer = await held({ ...(spawnFn ? { spawnFn } : {}), ...ask, proxy: ask.proxy ?? proxy, blocklist, changedAt });
		const word = unreadable ? "unreadable" : answer.held === true ? "held" : answer.unread ? "unread" : answer.why;
		if (!closed && states.get(ask.bin)?.word !== word && word !== "held") log("egress_lists_not_held", { proxy: ask.proxy ?? proxy, runtime: ask.bin, why: word });
		states.set(ask.bin, { word, at: now(), anySite: word === "held" && answer.anySite === true });
		return answer;
	};
	// Issue #1876: the other log's first read has no clock to compare with, so it is made as the first such job starts.
	const book = makeRefusalBook({ now, mono, onAnySite: () => void reached?.tick() });
	let reading = null;
	let reached = null;
	const helperOld = () => {
		try {
			return !/^\s*pass\)/m.test(read(join(PRIVATE_DIR_NAME, GRANT_HELPER_NAME)) ?? "pass)");
		} catch {
			return false;
		}
	};
	const jobEgress = makeJobEgress({ projects, triggerEgress: makeTriggerEgress({ triggersPath }), heldBy, book, projectOf: (job) => listProjectIdOf(job, projects()), helperOld });
	// Issue #1876: a venue with a policy of its own (openshell) has no proxy here, and keeps to the lists.
	const proxyBinOf = (job) => ({ local: "docker", podman: "podman" })[venueOf(job)];
	const anySite = (job) => states.get(proxyBinOf(job))?.anySite === true && hasAnySite(jobEgress.listsOf(job));
	return {
		jobEgress: { ...jobEgress, anySite },
		book,
		listsNeeded(job) {
			return hasLists(jobEgress.listsOf(job)) || (everyoneBlocks() ?? []).length > 0;
		},
		allowlist: (job) => {
			const blocked = blocklist(job);
			return [...new Set([...everyoneAllows(), ...jobEgress.listsOf(job).allow])].filter((entry) => !(entry.startsWith(".") ? blocked.some((block) => block.startsWith(".") && entry.endsWith(block)) : egressListed(blocked, entry) !== null));
		},
		blocklist,
		anySite,
		async proveAnySite(job) {
			const bin = proxyBinOf(job);
			if (!armed || bin === undefined || anySite(job)) return false;
			try {
				return hasAnySite(jobEgress.listsOf(job)) && Boolean((await heldBy({ bin, proxy })).unread);
			} catch {
				return true;
			}
		},
		siteOpen(job, { proved = false } = {}) {
			if (!(proved ? hasAnySite(jobEgress.listsOf(job)) : anySite(job))) return null;
			const blocked = blocklist(job);
			return (name) => egressNameProblem(name) === null && egressListed(blocked, name) === null;
		},
		everyoneOps: (o) => makeEveryoneLists({ ...o, dir, armed, proxy, bins, readFileSync, statSync, held: (ask) => heldBy(ask), log, ...(spawnFn ? { spawnFn } : {}) }),
		/** Issue #1745: every refusal until now is counted, where this host counts them. */
		settle: async () => void (await Promise.all([reading?.settle(), reached?.settle()])),
		// A host with no proxy of its own runs its jobs on a venue that writes these lists into each job's policy itself (openshell).
		field: () => heldField(bins.length === 0 ? [["openshell", everyoneBlocks() === null ? "unreadable" : "held"]] : [...states].map(([bin, state]) => [bin, state.word]), { armed }),
		anySiteField: () => anySiteField(bins.length === 0 ? [] : [...states].map(([bin, state]) => [bin, state.anySite]), { armed }),
		start() {
			if (!armed || bins.length === 0) return { close: async () => {} };
			const prove = () => Promise.all(bins.filter((bin) => now() - (states.get(bin)?.at ?? 0) >= HELD_EVERY_MS - 1_000).map((bin) => heldBy({ bin, proxy }).catch(() => {})));
			void prove();
			const timer = timers.setInterval(prove, HELD_EVERY_MS);
			timer?.unref?.();
			const reader = redis === null ? null : makeRefusalReader({ proxies: bins.map((bin) => ({ bin, proxy })), book, store: makeRefusalStore({ redis, host }), everyone: () => ({ allow: everyoneAllows(), block: everyoneBlocks() ?? [] }), listsOf: (job) => jobEgress.listsOf(job), log, now, timers, ...(spawnFn ? { spawnFn } : {}) });
			reading = reader;
			reached = redis === null ? null : makeRefusalReader({ proxies: bins.map((bin) => ({ bin, proxy })), book, store: makeRefusalStore({ redis, host, keyFor: reachedKeyFor, runKeyFor: null }), everyone: () => ({ allow: [], block: [] }), log, now, timers, kind: REACHED_KIND, ...(spawnFn ? { spawnFn } : {}) });
			return {
				async close() {
					closed = true;
					timers.clearInterval(timer);
					reader?.stop();
					reached?.stop();
				},
			};
		},
	};
}
