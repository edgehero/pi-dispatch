/**
 * Doctor's line on the egress lists (issue #1416, REQ-EGRESS-ALLOWLIST): whether the running proxy holds everyone's blocklist and the
 * hosts a project or an automation adds or blocks, and so whether it records what it refuses. The worker's own proof
 * (`proxyHoldsLists`), so doctor and a job's start cannot disagree.
 */
import { readFileSync as fsReadFileSync, statSync as fsStatSync } from "node:fs";
import { join } from "node:path";
import { parseAllowlist } from "./egress-allowlist.mjs";
import { proxyHoldsLists } from "./egress-held.mjs";
import { BLOCKLIST_NAME } from "./egress-proxy-state.mjs";

const WHY = Object.freeze({
	rules: "its rules are from before the lists, or were edited",
	"not-loaded": "squid has not read the rules its file holds now",
	helper: "its grant helper (egress-private/endpoint-grant) is from before them",
	blocklist: `it does not see this folder's ${BLOCKLIST_NAME}`,
	stale: `${BLOCKLIST_NAME} was changed after squid last read it`,
});

/** Everyone's blocklist is there and cannot be read: what it blocks is not known here, and jobs with no list of their own run. */
function unreadable({ prefix, error }) {
	const folder = error?.code === "EISDIR";
	return {
		ok: false,
		label: `${prefix}Everyone's blocked hosts cannot be read: ${BLOCKLIST_NAME} in this folder ${folder ? "is a folder, not a file, so it blocks nothing" : `did not open (${error?.code ?? "no reason given"}), so whether it holds is not known`}. Jobs run all the same, and a job whose project or automation adds or blocks a host is refused (egress-lists-unenforced)`,
		fix: folder ? `Docker makes a folder where a mounted file is missing: remove it (\`rmdir ${BLOCKLIST_NAME}\`), run \`pi-dispatch init\`, which writes the file, then \`pi-dispatch up\`` : `make ${BLOCKLIST_NAME} readable for the account the worker runs as`,
	};
}

/**
 * The check, or null for a proxy whose blocklist nobody can judge here. `run(bin, args)` answers `{ code, stdout }`. `anySite` names the projects
 * whose jobs reach any public site (issue #1876): a proxy that cannot hold those to the public internet keeps them to the lists, and that is said.
 */
export async function egressListsCheck({ bin, proxy, dir, prefix = "", custom = false, readFileSync = fsReadFileSync, statSync = fsStatSync, run, held = proxyHoldsLists, anySite = [] }) {
	let blocklist = null;
	let changedAt = null;
	try {
		blocklist = readFileSync(join(dir, BLOCKLIST_NAME), "utf8");
		changedAt = statSync(join(dir, BLOCKLIST_NAME)).mtimeMs;
	} catch (error) {
		// Not there: the proof then says that the proxy does not see it. There and unreadable is said for itself, and loudest: jobs run.
		if (error?.code !== "ENOENT") return unreadable({ prefix, error });
	}
	const answer = await held({ bin, proxy, blocklist, changedAt, run: (_spawn, command, args) => run(command, args) });
	if (answer.held === true) {
		const label = `${prefix}Egress lists hold in ${proxy}: everyone's blocklist and the hosts projects and automations add or block; what it refuses is recorded. An edit of egress-allowlist.conf by hand that was not reloaded cannot be seen here`;
		if (anySite.length === 0) return { ok: true, label };
		const [who, them] = anySite.length === 1 ? [`project ${anySite[0]} has`, "its"] : [`${anySite.length} projects have`, "their"];
		if (answer.anySite === true) return { ok: true, label: `${label}. ${who[0].toUpperCase()}${who.slice(1)} Any site on, and this proxy holds ${them} jobs to the public internet and to what nobody blocks` };
		return {
			ok: false,
			warn: true,
			label: `${label}. ${who[0].toUpperCase()}${who.slice(1)} Any site on, and this proxy cannot hold a job to the public internet yet, so ${them} jobs here reach only what the lists allow`,
			fix: custom ? "PI_EGRESS_PROXY names your own proxy: give it the shipped rules and the shipped helper (docs/egress.md), then recreate it" : "`pi-dispatch up` from the deployment folder brings the proxy to this release and recreates it once; that ends the connections of jobs that run now",
		};
	}
	if (answer.unread) return { ok: false, warn: true, label: `${prefix}Egress lists: ${proxy} did not say whether it holds them`, fix: `re-run doctor; if it stays, \`${bin} logs ${proxy}\`` };
	const blocks = blocklist === null ? 0 : parseAllowlist(blocklist).length;
	if (answer.why === "helper") {
		return {
			ok: false,
			label: `${prefix}The egress proxy ${proxy} refuses every request: it runs this release's rules, and ${WHY.helper}. Every job here is refused before it starts (egress-helper-outdated)`,
			fix: custom ? "PI_EGRESS_PROXY names your own proxy: give it the shipped helper beside the shipped rules (docs/egress.md)" : "`pi-dispatch up` from the deployment folder puts the helper back to this release's copy",
		};
	}
	const stale = answer.why === "stale";
	return {
		ok: false,
		// Jobs run as they did before the lists while there is none to hold; a blocklist with a name refuses every job.
		...(blocks === 0 && { warn: true }),
		label: `${prefix}Egress lists do not hold in ${proxy}: ${WHY[answer.why]}. ${stale ? "What was blocked since may still be open, and " : "What it refuses is not recorded, and "}${blocks > 0 ? `every job here is refused (egress-lists-unenforced), since ${BLOCKLIST_NAME} blocks ${blocks === 1 ? "a host" : `${blocks} hosts`}` : "a job whose project or automation adds or blocks a host is refused (egress-lists-unenforced)"}`,
		fix: stale ? `reload it: \`${bin} exec ${proxy} squid -k parse && ${bin} exec ${proxy} squid -k reconfigure\`` : custom ? "PI_EGRESS_PROXY names your own proxy: give it the shipped rules, the blocklist's mount and the log's tmpfs (docs/egress.md), then recreate it" : "`pi-dispatch up` from the deployment folder refreshes the rules and recreates the proxy once; that ends the connections of jobs that run now",
	};
}
