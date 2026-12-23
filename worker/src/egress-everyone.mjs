/**
 * Everyone's egress lists changed on this host (issue #1416, INT-HOST-REQUESTS `egress-lists`, REQ-EGRESS-ALLOWLIST): a person's
 * Confirm on a console adds names to `egress-allowlist.conf` or `egress-blocklist.conf` in the deployment folder, or takes them out,
 * and the proxies that run here read the file again.
 *
 * WHAT CAN GO WRONG IS WHAT SHAPES THIS. Measured on the pinned squid (6.13): a list that holds a name and a wider one that covers
 * it, the narrower one first, or `example.com` beside `.example.com` in either order, ENDS squid at its next read (`FATAL:
 * Bungled`), and every job loses its network. So a wider name takes out what it covers, a name already covered is not written, and
 * the rules are parsed by the squid that will read them (`squid -k parse`) before it is told to: a file it refuses is put back as
 * it was and nothing is read.
 *
 * ONE READ FOR ONE CONFIRM. A reconfigure keeps every open connection and fails a few new ones for a moment (2 to 3 % at 1,000
 * at once, measured), so a request carries every name of one change (`EGRESS_LIST_MAX` at most) and the proxy reads once.
 *
 * NEVER A BLOCK THAT DOES NOT HOLD. A block is refused (`egress-lists-unheld`) while a proxy that runs here does not hold the
 * blocklist (`proxyHoldsLists`); and a proxy that does not see the file this host wrote (a mount on an older copy) has it put back
 * (`egress-mount-stale`). In both, `pi-dispatch up` recreates the proxy.
 *
 * Written in place (`writeInPlace`), since a file renamed over the path is one the proxy's mount never sees.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync as fsReadFileSync, statSync as fsStatSync } from "node:fs";
import { join } from "node:path";
import { parseAllowlist } from "./egress-allowlist.mjs";
import { writeInPlace } from "./egress-cli.mjs";
import { proxyHoldsLists } from "./egress-held.mjs";
import { coveringEntry, egressNameProblem } from "./egress-names.mjs";
import { ALLOWLIST_TARGET, BLOCKLIST_NAME, BLOCKLIST_TARGET } from "./egress-proxy-state.mjs";
import { runWithInput } from "./endpoint-grants.mjs";

const LISTS = Object.freeze({ allow: { file: "egress-allowlist.conf", target: ALLOWLIST_TARGET }, block: { file: BLOCKLIST_NAME, target: BLOCKLIST_TARGET } });
const COMMAND_MS = 10_000;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/**
 * The reload's argv. squid's log knows a reconfigure to the second, and the proof (egress-held.mjs) takes the file as read only where
 * its own time (`changedAt`, ms) is before that second, so the reload waits for the next one: a second at most, and 3 where the clocks differ.
 */
export function reloadArgs(proxy, changedAt) {
	const second = Number.isFinite(changedAt) ? Math.floor(changedAt / 1000) : 0;
	return ["exec", proxy, "sh", "-c", `n=0; while [ "$(date +%s)" -le ${second} ] && [ $n -lt 15 ]; do sleep 0.2; n=$((n+1)); done; exec squid -k reconfigure`];
}

/**
 * A list file's text with `names` added or removed: `{ text, changed, covered, folded }`. `changed` are the names that do change
 * something; `covered` the ones that do not open or shut anything more (an add), or stay so through a wider name after it (a
 * removal), each `{ name, by }`; `folded` the entries a wider name took the place of. Comments and every other line stay.
 */
export function editListText(text, { change, names }) {
	let lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	const entryOf = (line) => parseAllowlist(line)[0] ?? null;
	const entries = () => lines.map(entryOf).filter((entry) => entry !== null);
	const changed = [];
	const covered = [];
	const folded = [];
	for (const name of names) {
		if (change === "remove") {
			const had = entries().includes(name);
			if (had) {
				lines = lines.filter((line) => entryOf(line) !== name);
				changed.push(name);
			}
			const by = coveringEntry(entries(), name);
			if (by !== null) covered.push({ name, by });
			continue;
		}
		const by = coveringEntry(entries(), name);
		if (by !== null) {
			covered.push({ name, by });
			continue;
		}
		const under = (entry) => name.startsWith(".") && (entry === name.slice(1) || entry.endsWith(name));
		for (const entry of entries().filter(under)) if (!folded.includes(entry)) folded.push(entry);
		lines = [...lines.filter((line) => !under(entryOf(line) ?? "")), name];
		changed.push(name);
	}
	return { text: lines.length === 0 ? "" : `${lines.join("\n")}\n`, changed, covered, folded: folded.filter((entry) => !names.includes(entry)) };
}

/**
 * The host's operation, `{ plan(input), apply(input, expected) }`, a plan a pure observation and an apply bound to its digest, as
 * every host operation's. `dir` the deployment folder; `armed` whether this host runs the policy; `bins` the runtimes of the
 * venues that have a proxy (none for an OpenShell-only host, whose policies read the files at each start); `lock()` the
 * deployment's setup lock; `after()` told once a change landed. Every dependency is injected.
 */
export function makeEveryoneLists({ host, dir, armed, proxy, bins = [], lock = () => ({ release() {} }), readFileSync = fsReadFileSync, statSync = fsStatSync, write = writeInPlace, held = proxyHoldsLists, run = runWithInput, spawnFn = nodeSpawn, after = () => {}, log = () => {} }) {
	const command = (bin, args) => run(spawnFn, bin, args, "", { timeoutMs: COMMAND_MS });
	/** The file's own time (ms), or null where it cannot be said, which proves nothing. */
	const changedAt = (list) => {
		try {
			return statSync(join(dir, LISTS[list].file)).mtimeMs;
		} catch {
			return null;
		}
	};

	/** The runtimes whose proxy runs now, or null where one could not say. */
	async function running() {
		// A listing, not an inspect: it answers an empty list for a proxy that is not there, and an inspect fails for that and for
		// a runtime that does not answer alike.
		const states = await Promise.all(bins.map(async (bin) => ({ bin, answer: await command(bin, ["ps", "--filter", `name=${proxy}`, "--filter", "status=running", "--format", "{{.Names}}"]) })));
		if (states.some(({ answer }) => answer.code !== 0)) return null;
		return states.filter(({ answer }) => String(answer.stdout).split("\n").some((name) => name.trim() === proxy)).map(({ bin }) => bin);
	}

	async function look(input) {
		if (!armed) return refused("egress-off");
		// Judged by the lists' one rule here too, whatever asked. A removal takes any entry the file holds.
		if (input.change === "add" && input.names.some((name) => egressNameProblem(name, { list: input.list }) !== null)) return refused("invalid-request");
		const { file } = LISTS[input.list];
		let text;
		let other;
		try {
			text = readFileSync(join(dir, file), "utf8");
			other = input.list === "allow" ? readFileSync(join(dir, LISTS.block.file), "utf8") : null;
		} catch (error) {
			// The blocklist of a deployment from before it: there is nothing it could take away from an allow.
			if (text === undefined || error?.code !== "ENOENT") return refused("egress-file-unwritable");
			other = "";
		}
		const edit = editListText(text, input);
		const proxies = await running();
		if (proxies === null) return refused("unavailable");
		const blocks = other === null ? [] : parseAllowlist(other);
		const plan = {
			list: input.list,
			change: input.change,
			names: edit.changed,
			covered: edit.covered.filter(({ by }) => egressNameProblem(by, { list: "block" }) === null),
			folded: edit.folded.filter((entry) => egressNameProblem(entry, { list: "block" }) === null).slice(0, 32),
			shut: input.change === "add" && input.list === "allow" ? input.names.filter((name) => coveringEntry(blocks, name) !== null) : [],
			proxies,
		};
		if (edit.changed.length === 0) return { state: "unchanged", reason: "ready", plan };
		if (input.list === "block") {
			for (const bin of proxies) {
				const answer = await held({ spawnFn, bin, proxy, blocklist: text, changedAt: changedAt(input.list), run });
				// A hand's edit nobody reloaded is no reason to refuse: this change reloads the file.
				if (answer.held !== true && answer.why !== "stale") return refused(answer.unread ? "unavailable" : "egress-lists-unheld");
			}
		}
		return { state: "planned", text, next: edit.text, plan, digest: sha256(JSON.stringify({ op: "egress-lists", host, input, file: sha256(text), proxies })) };
	}

	/** Whether the proxy sees `text` at the list's mount and squid takes the rules with it: null, or why not. */
	async function wrong(bin, list, text) {
		const seen = await command(bin, ["exec", proxy, "sh", "-c", `sha256sum < ${LISTS[list].target}`]);
		if (seen.code !== 0) return "unavailable";
		if (!String(seen.stdout).startsWith(`${sha256(text)} `)) return "egress-mount-stale";
		const parsed = await command(bin, ["exec", proxy, "squid", "-k", "parse"]);
		return parsed.code === 0 ? null : parsed.code === null ? "unavailable" : "egress-rules-refused";
	}

	return {
		async plan(input) {
			const got = await look(input);
			return got.state === "planned" ? { state: "planned", reason: "ready", digest: got.digest, plan: got.plan } : got;
		},
		async apply(input, expected) {
			const locked = lock();
			if (locked?.refusal) return refused(locked.refusal);
			try {
				const got = await look(input);
				if (got.state !== "planned") return got;
				if (got.digest !== expected) return refused("plan-stale");
				const path = join(dir, LISTS[input.list].file);
				/** The file as it was: true, or false where that failed too, and the file may then hold neither. */
				const putBack = () => {
					try {
						write(path, got.text);
						return true;
					} catch {
						return false;
					}
				};
				const undone = (reason) => {
					if (putBack()) return refused(reason);
					log("egress_lists_file_broken", { list: input.list });
					return { state: "partial", reason: "egress-file-unwritable", plan: got.plan };
				};
				try {
					write(path, got.next);
				} catch (error) {
					return error?.untouched === true || ["ENOENT", "EACCES", "EPERM", "EROFS", "ELOOP"].includes(error?.code) ? refused("egress-file-unwritable") : undone("egress-file-unwritable");
				}
				for (const bin of got.plan.proxies) {
					const why = await wrong(bin, input.list, got.next);
					if (why !== null) return undone(why);
				}
				const read = await Promise.all(got.plan.proxies.map((bin) => command(bin, reloadArgs(proxy, changedAt(input.list)))));
				log("egress_lists_changed", { list: input.list, change: input.change, names: got.plan.names.length, proxies: got.plan.proxies.length });
				after();
				if (read.some((answer) => answer.code !== 0)) return { state: "partial", reason: "egress-reload-failed", effects: ["write-egress-list"], plan: got.plan };
				return { state: "applied", reason: "ready", effects: ["write-egress-list", ...(read.length > 0 ? ["reload-egress"] : [])], plan: got.plan };
			} finally {
				locked?.release?.();
			}
		},
	};
}
