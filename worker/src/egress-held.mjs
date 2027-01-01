/**
 * Whether the RUNNING egress proxy holds the lists of issue #1416: everyone's blocklist, and the hosts a project or an
 * automation adds or blocks (REQ-EGRESS-ALLOWLIST, INT-EGRESS-POLICY-CONTRACT). Asked before a job that has any list spends
 * anything, and again when a list reaches a job that already runs. A proxy started before the lists reads neither, so a host
 * a person blocked would be open there while every page says it is shut.
 *
 * One command in the proxy's container, read only. What it proves, and by what:
 *   - its rules are the shipped ones, in their order (`rulesHoldLists` on the file it mounts);
 *   - squid RUNS those rules, rather than having them in a file it has not read: it opens its refusal log when it reads
 *     rules that name one, and the log's folder is a tmpfs that starts empty with the container, so the log is there only
 *     where this squid read them;
 *   - the helper it mounts knows the lists' questions: one from before them answers ERR to every one, and the new rules then
 *     refuse every request of every job;
 *   - the blocklist it sees is this deployment's: a file saved by rename leaves a single-file mount on the old copy;
 *   - squid has READ that blocklist since it was last changed: the file's own time is before the squid that runs began, or
 *     before the second of a reconfigure in squid's log. It is the file's time and no more: a copy that keeps an old one
 *     (`cp -p`) is not noticed, which docs/egress.md says. The time is read on the host: Docker on a Mac shows a container the
 *     new text beside the old time for some seconds (measured).
 * It also says whether the proxy can hold ANY SITE (issue #1876, `anySite`): its rules are this release's, squid runs them, which the
 * second log proves as the first does, and the helper knows the question. A proxy from before it holds the lists all the same.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { BLOCKLIST_TARGET, GRANT_HELPER_TARGET, REACHED_LOG_PATH, REFUSAL_LOG_PATH, rulesHoldAnySite, rulesHoldLists } from "./egress-proxy-state.mjs";
import { runWithInput } from "./endpoint-grants.mjs";

const MARK = "== pi-dispatch lists ==";
/** The bound on the one command. */
export const HELD_CHECK_MS = 15_000;

/**
 * The command's argv: the rules, a mark, whether the refusal log is there, what the helper answers for a network with no grant (`OK`
 * where it knows `pass`), then the second of the last reconfigure (0 for none) and the instant the squid that runs began, the digest of the blocklist it sees (which may be long), and whether it can hold any site.
 */
export function heldArgs(proxy) {
	const script = [
		`cat /etc/squid/squid.conf && echo '${MARK}' || exit 1`,
		`if [ -f ${REFUSAL_LOG_PATH} ]; then echo log; else echo none; fi`,
		`h=$(echo '127.0.0.1 pi-dispatch.invalid pass' | ${GRANT_HELPER_TARGET} 2>/dev/null | head -c 9); echo "helper $h"`,
		"r=$(awk '/[|] Reconfiguring Squid Cache/ {r=$1\" \"$2} END {print r}' /var/log/squid/cache.log 2>/dev/null | tr -d '|')",
		'if [ -n "$r" ]; then r=$(date -d "$r" +%s); else r=0; fi',
		"u=$(cut -d' ' -f1 /proc/uptime); b=$(awk '{print $22}' /proc/$(cat /run/squid.pid)/stat)",
		`echo "read $r $(($(date +%s%N | cut -c1-13)-\${u%.*}\${u#*.}0+b*10))"`,
		`sha256sum < ${BLOCKLIST_TARGET} || echo none`,
		`if [ -f ${REACHED_LOG_PATH} ] && grep -q '^[[:space:]]*anysite)' ${GRANT_HELPER_TARGET}; then echo any; else echo listed; fi`,
	].join("\n");
	return ["exec", proxy, "sh", "-c", script];
}

/** Whether squid read the file after `changedAt` (ms), from the `read` line: strictly after, since a reconfigure is known to the second. */
function readSince(line, changedAt) {
	const m = /^read (\d{1,12}) (\d{1,15})$/.exec(line);
	return m !== null && Number.isFinite(changedAt) && (Math.floor(changedAt / 1000) < Number(m[1]) || changedAt < Number(m[2]));
}

/**
 * The command's answer judged: `{ held: true, anySite? }`, or `{ held: false, why }`: `rules` (older or edited rules), `not-loaded` (the
 * file is current and squid has not read it), `helper` (these rules beside a helper from before the lists: every request is refused),
 * `blocklist` (it does not see this deployment's blocklist), `stale` (it does, and squid has not read it since it changed).
 * `blocklist` is the host's own text of the file, null where it could not be read, which is never held, and `changedAt` the file's
 * own time there, taken after the text.
 */
export function judgeHeld(stdout, { blocklist, changedAt }) {
	const text = String(stdout ?? "");
	const at = text.lastIndexOf(`${MARK}\n`);
	const rules = at === -1 ? text : text.slice(0, at);
	if (!rulesHoldLists(rules)) return { held: false, why: "rules" };
	if (at === -1) return { held: false, why: "blocklist" };
	const [log, helper, read, digest, any] = text.slice(at + MARK.length + 1).split("\n");
	if (log !== "log") return { held: false, why: "not-loaded" };
	if (helper !== "helper OK") return { held: false, why: "helper" };
	if (typeof blocklist !== "string" || !String(digest).startsWith(`${createHash("sha256").update(blocklist).digest("hex")} `)) return { held: false, why: "blocklist" };
	return readSince(read, changedAt) ? { held: true, ...(any === "any" && rulesHoldAnySite(rules) && { anySite: true }) } : { held: false, why: "stale" };
}

/**
 * `judgeHeld` of the proxy itself. A command that did not run, or whose rules could not be read, is `{ unread: true }`: the
 * caller retries rather than call the proxy old. A blocklist that is not there ends the command after the rules, and is judged.
 */
export async function proxyHoldsLists({ spawnFn = nodeSpawn, bin = "docker", proxy, blocklist, changedAt, run = runWithInput, timeoutMs = HELD_CHECK_MS }) {
	const answer = await run(spawnFn, bin, heldArgs(proxy), "", { timeoutMs });
	if (answer.code === 0 || String(answer.stdout ?? "").includes(MARK)) return judgeHeld(answer.stdout, { blocklist, changedAt });
	return { unread: true };
}
