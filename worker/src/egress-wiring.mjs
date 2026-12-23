/**
 * The worker's side of issue #1416 in one place, for start.mjs: this host's lists, the proof that its proxies hold them, and the
 * reader of what they refused (REQ-EGRESS-ALLOWLIST). Every file is read when it is asked about, so an edit needs no restart.
 */
import { readFileSync as fsReadFileSync } from "node:fs";
import { join } from "node:path";
import { makeEveryoneLists } from "./egress-everyone.mjs";
import { proxyHoldsLists } from "./egress-held.mjs";
import { hasLists } from "./egress-lists.mjs";
import { egressListed } from "./egress-names.mjs";
import { BLOCKLIST_NAME } from "./egress-proxy-state.mjs";
import { makeJobEgress, makeRefusalBook, makeRefusalReader, makeRefusalStore } from "./egress-refusals.mjs";
import { DEFAULT_EGRESS_PROXY } from "./egress.mjs";
import { heldField } from "./host-registry.mjs";
import { parseAllowlist } from "./egress-allowlist.mjs";
import { projectOf } from "./projects.mjs";
import { makeTriggerEgress } from "./triggers-file.mjs";

/** How often the proof is asked for the machine's own line when no job asked. */
export const HELD_EVERY_MS = 300_000;
/**
 * `makeEgressWiring({ dir, armed, proxy, bins, projects, triggersPath, redis, log })`:
 *
 *   jobEgress          what `run-container.mjs` takes
 *   listsNeeded(job)   whether any list has to hold for the job: its own, or a block of everyone's
 *   allowlist(job), blocklist(job)   every level together, an allow a block takes away whole left out, for the venue that writes a
 *                      policy of its own (openshell) and the checks before a job is started
 *   field()            the registry's `egressLists`
 *   everyoneOps(o)     the host operation that changes everyone's lists here, `o` its `{ host, lock }`
 *   start()            begins the reads and answers `{ close() }`
 */
export function makeEgressWiring({ dir, armed, proxy = DEFAULT_EGRESS_PROXY, bins = [], projects, triggersPath, redis = null, log = () => {}, now = () => Date.now(), readFileSync = fsReadFileSync, held = proxyHoldsLists, timers = { setInterval, clearInterval }, spawnFn }) {
	const read = (name) => {
		try {
			return readFileSync(join(dir, name), "utf8");
		} catch (error) {
			if (error?.code === "ENOENT") return null;
			throw error;
		}
	};
	const everyone = () => ({ allow: parseAllowlist(read("egress-allowlist.conf")), block: parseAllowlist(read(BLOCKLIST_NAME)) });
	const blocklist = (job) => [...everyone().block, ...jobEgress.listsOf(job).block];
	const states = new Map();
	const heldBy = async (ask) => {
		let blocklist = null;
		try {
			blocklist = read(BLOCKLIST_NAME);
		} catch {
			// unreadable here: not proved, which refuses
		}
		const answer = await held({ ...(spawnFn ? { spawnFn } : {}), ...ask, proxy: ask.proxy ?? proxy, blocklist });
		const word = answer.held === true ? "held" : answer.unread ? "unread" : answer.why;
		if (states.get(ask.bin)?.word !== word && word !== "held") log("egress_lists_not_held", { proxy: ask.proxy ?? proxy, runtime: ask.bin, why: word });
		states.set(ask.bin, { word, at: now() });
		return answer;
	};
	const book = makeRefusalBook({ now });
	const jobEgress = makeJobEgress({ projects, triggerEgress: makeTriggerEgress({ triggersPath }), heldBy, book, projectOf: (job) => projectOf(job, projects()) });
	return {
		jobEgress,
		book,
		listsNeeded(job) {
			if (hasLists(jobEgress.listsOf(job))) return true;
			try {
				return parseAllowlist(read(BLOCKLIST_NAME)).length > 0;
			} catch {
				return true;
			}
		},
		allowlist: (job) => {
			const blocked = blocklist(job);
			return [...new Set([...everyone().allow, ...jobEgress.listsOf(job).allow])].filter((entry) => !(entry.startsWith(".") ? blocked.some((block) => block.startsWith(".") && entry.endsWith(block)) : egressListed(blocked, entry) !== null));
		},
		blocklist,
		everyoneOps: (o) => makeEveryoneLists({ ...o, dir, armed, proxy, bins, readFileSync, held: (ask) => heldBy(ask), log, ...(spawnFn ? { spawnFn } : {}) }),
		field: () => heldField([...states].map(([bin, state]) => [bin, state.word]), { armed }),
		start() {
			if (!armed || bins.length === 0) return { close: async () => {} };
			const prove = () => Promise.all(bins.filter((bin) => now() - (states.get(bin)?.at ?? 0) >= HELD_EVERY_MS - 1_000).map((bin) => heldBy({ bin, proxy }).catch(() => {})));
			void prove();
			const timer = timers.setInterval(prove, HELD_EVERY_MS);
			timer?.unref?.();
			const reader = redis === null ? null : makeRefusalReader({ proxies: bins.map((bin) => ({ bin, proxy })), book, store: makeRefusalStore({ redis }), everyone, listsOf: (job) => jobEgress.listsOf(job), log, now, timers, ...(spawnFn ? { spawnFn } : {}) });
			return {
				async close() {
					timers.clearInterval(timer);
					reader?.stop();
				},
			};
		},
	};
}
