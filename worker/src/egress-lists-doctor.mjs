/**
 * Doctor's line on the egress lists (issue #1416, REQ-EGRESS-ALLOWLIST): whether the running proxy holds everyone's blocklist and the
 * hosts a project or an automation adds or blocks, and so whether it records what it refuses. The worker's own proof
 * (`proxyHoldsLists`), so doctor and a job's start cannot disagree.
 */
import { readFileSync as fsReadFileSync } from "node:fs";
import { join } from "node:path";
import { parseAllowlist } from "./egress-allowlist.mjs";
import { proxyHoldsLists } from "./egress-held.mjs";
import { BLOCKLIST_NAME } from "./egress-proxy-state.mjs";

const WHY = Object.freeze({
	rules: "its rules are from before the lists, or were edited",
	"not-loaded": "squid has not read the rules its file holds now",
	blocklist: `it does not see this folder's ${BLOCKLIST_NAME}`,
});

/** The check, or null for a proxy whose blocklist nobody can judge here. `run(bin, args)` answers `{ code, stdout }`. */
export async function egressListsCheck({ bin, proxy, dir, prefix = "", custom = false, readFileSync = fsReadFileSync, run, held = proxyHoldsLists }) {
	let blocklist = null;
	try {
		blocklist = readFileSync(join(dir, BLOCKLIST_NAME), "utf8");
	} catch {
		// Not there or not readable: the proof then says that the proxy does not see it.
	}
	const answer = await held({ bin, proxy, blocklist, run: (_spawn, command, args) => run(command, args) });
	if (answer.held === true) return { ok: true, label: `${prefix}Egress lists hold in ${proxy}: everyone's blocklist and the hosts projects and automations add or block; what it refuses is recorded` };
	if (answer.unread) return { ok: false, warn: true, label: `${prefix}Egress lists: ${proxy} did not say whether it holds them`, fix: `re-run doctor; if it stays, \`${bin} logs ${proxy}\`` };
	const blocks = blocklist === null ? 0 : parseAllowlist(blocklist).length;
	return {
		ok: false,
		// Jobs run as they did before the lists while there is none to hold; a blocklist with a name refuses every job.
		...(blocks === 0 && { warn: true }),
		label: `${prefix}Egress lists do not hold in ${proxy}: ${WHY[answer.why]}. What it refuses is not recorded, and ${blocks > 0 ? `every job here is refused (egress-lists-unenforced), since ${BLOCKLIST_NAME} blocks ${blocks === 1 ? "a host" : `${blocks} hosts`}` : "a job whose project or automation adds or blocks a host is refused (egress-lists-unenforced)"}`,
		fix: custom ? "PI_EGRESS_PROXY names your own proxy: give it the shipped rules, the blocklist's mount and the log's tmpfs (docs/egress.md), then recreate it" : "`pi-dispatch up` from the deployment folder refreshes the rules and recreates the proxy once; that ends the connections of jobs that run now",
	};
}
