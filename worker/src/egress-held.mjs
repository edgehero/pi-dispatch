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
 *   - the blocklist it sees is this deployment's: a file saved by rename leaves a single-file mount on the old copy.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { BLOCKLIST_TARGET, REFUSAL_LOG_PATH, rulesHoldLists } from "./egress-proxy-state.mjs";
import { runWithInput } from "./endpoint-grants.mjs";

const MARK = "== pi-dispatch lists ==";
/** The bound on the one command. */
export const HELD_CHECK_MS = 15_000;

/** The command's argv: the rules, a mark, whether the refusal log is there, and the digest of the blocklist it sees (which may be long). */
export function heldArgs(proxy) {
	return ["exec", proxy, "sh", "-c", `cat /etc/squid/squid.conf && echo '${MARK}' && if [ -f ${REFUSAL_LOG_PATH} ]; then echo log; else echo none; fi && sha256sum < ${BLOCKLIST_TARGET}`];
}

/**
 * The command's answer judged: `{ held: true }`, or `{ held: false, why }`: `rules` (older or edited rules), `not-loaded` (the
 * file is current and squid has not read it), `blocklist` (it does not see this deployment's blocklist). `blocklist` is the
 * host's own text of the file, null where it could not be read, which is never held.
 */
export function judgeHeld(stdout, { blocklist }) {
	const text = String(stdout ?? "");
	const at = text.lastIndexOf(`${MARK}\n`);
	if (!rulesHoldLists(at === -1 ? text : text.slice(0, at))) return { held: false, why: "rules" };
	if (at === -1) return { held: false, why: "blocklist" };
	const rest = text.slice(at + MARK.length + 1);
	const line = rest.indexOf("\n");
	if (rest.slice(0, line) !== "log") return { held: false, why: "not-loaded" };
	return typeof blocklist === "string" && rest.slice(line + 1).startsWith(`${createHash("sha256").update(blocklist).digest("hex")} `) ? { held: true } : { held: false, why: "blocklist" };
}

/**
 * `judgeHeld` of the proxy itself. A command that did not run, or whose rules could not be read, is `{ unread: true }`: the
 * caller retries rather than call the proxy old. A blocklist that is not there ends the command after the rules, and is judged.
 */
export async function proxyHoldsLists({ spawnFn = nodeSpawn, bin = "docker", proxy, blocklist, run = runWithInput, timeoutMs = HELD_CHECK_MS }) {
	const answer = await run(spawnFn, bin, heldArgs(proxy), "", { timeoutMs });
	if (answer.code === 0 || String(answer.stdout ?? "").includes(MARK)) return judgeHeld(answer.stdout, { blocklist });
	return { unread: true };
}
