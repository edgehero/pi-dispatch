/**
 * This machine's egress proxy, asked by a person (issue #1361, INT-HOST-REQUESTS, REQ-EGRESS-ALLOWLIST): `proxy-reload` has it
 * read its rules and lists again, `proxy-rules` puts the rules this release ships in place of this folder's copy.
 *
 * A RELOAD ENDS NOTHING (OQ-062, measured): `squid -k reconfigure` keeps every open connection. NEW RULES RESTART THE PROXY: the
 * file is mounted by itself, so a rename over it is seen only by a container that starts again, and that ends the tunnels of the
 * jobs that run. So their plan names those jobs, and its digest binds them.
 *
 * AN OPERATOR'S OWN LINES STAY, AND SO DOES WHAT THEY TOOK AWAY. The file is held against the rules of the release it came from
 * (`SHIPPED_RULES`), told by a comment only that release had. A directive beside those is the operator's: it goes back behind the
 * shipped one it stood behind, with the comment lines right above it, since squid reads its rules in order; but never an access
 * rule ahead of the two blocks, which win over every list (issue #1416). A shipped directive that is gone, changed or in another
 * place is the operator's too, most often a narrower rule: nothing is written, and the refusal names each (`proxy-rules-yours`).
 * Nor is it where the release cannot be told (`proxy-rules-unknown`), or an own line has no place in the new rules
 * (`proxy-lines-unplaced`). `pi-dispatch up` shows both files. The old file stays beside the new one (`replaceProxyConfCopy`).
 *
 * THE SQUID THAT WILL READ THEM TAKES THEM FIRST: the new text is parsed inside the running proxy, with every file it includes,
 * before a byte is written. Rules that need a mount this proxy does not have fail there, and only `up` can add one.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readPackagedProxyConf, replaceProxyConfCopy } from "./egress-conf-copy.mjs";
import { reloadArgs } from "./egress-everyone.mjs";
import { runWithInput } from "./endpoint-grants.mjs";
import { QUADLET_FILES, proxyConfCopyPath } from "./podman-stack.mjs";

const COMMAND_MS = 15_000;
const RESTART_MS = 60_000;
const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/** The hosts of the operator's allowlist, as the first releases wrote it. */
const OLD_ALLOWED = 'acl allowed dstdomain "/etc/pi-dispatch/allowlist.conf"';
const ALLOWED = 'acl allowed dstdomain -n "/etc/pi-dispatch/allowlist.conf"';
const LOCAL = "acl to_host_local dst 127.0.0.0/8 0.0.0.0/32 169.254.0.0/16 10.0.2.2/32 ::1 ::/128 fe80::/10";
/**
 * Every shape of `deploy/egress-proxy.conf` a release shipped, oldest first: `since`, a comment line (`says`) that no earlier shape
 * had and every release of this one has, and its directives in their order. A release that changes a directive adds a shape.
 */
export const SHIPPED_RULES = Object.freeze([
	{ since: "1.1.0", says: "# The operator's list. Bare hostnames, one per line; a leading dot matches subdomains (.github.com).", rules: [
		"http_port 3128", OLD_ALLOWED, "acl SSL_ports port 443", "acl CONNECT method CONNECT",
		"http_access deny CONNECT !SSL_ports", "http_access allow CONNECT allowed", "http_access allow allowed", "http_access deny all", "cache deny all",
	] },
	{ since: "2.0.0", says: "# these addresses would then reach them on a job's behalf. 0.0.0.0 and :: are loopback too on Linux.", rules: [
		"http_port 3128", ALLOWED, "acl SSL_ports port 443", "acl CONNECT method CONNECT", LOCAL, "http_access deny allowed to_host_local",
		"http_access deny CONNECT !SSL_ports", "http_access allow CONNECT allowed", "http_access allow allowed", "http_access deny all", "cache deny all",
	] },
	{ since: "3.0.0", says: "# from model-endpoints.json by `pi-dispatch egress render`, empty by default. It only adds a CONNECT", rules: [
		"http_port 3128", ALLOWED, "acl SSL_ports port 443", "acl Safe_ports port 80", "acl CONNECT method CONNECT", LOCAL, "http_access deny allowed to_host_local",
		"include /etc/pi-dispatch/model-endpoints.conf",
		"http_access deny CONNECT !SSL_ports", "http_access allow CONNECT allowed", "http_access deny !Safe_ports !CONNECT", "http_access allow allowed", "http_access deny all", "cache deny all",
	] },
	{ since: "5.4.0", says: "# allows below nor a plain request reach it. BEFORE the model include and the port-443 deny for the reason above.", rules: [
		"http_port 3128", ALLOWED, "acl SSL_ports port 443", "acl Safe_ports port 80", "acl CONNECT method CONNECT", LOCAL, "http_access deny allowed to_host_local",
		"include /etc/pi-dispatch/private/private-endpoints.conf", "include /etc/pi-dispatch/model-endpoints.conf",
		"http_access deny CONNECT !SSL_ports", "http_access allow CONNECT allowed", "http_access deny !Safe_ports !CONNECT", "http_access allow allowed", "http_access deny all", "cache deny all",
	] },
	{ since: "5.9.0", says: "# The blocklist (issue #1416), `egress-blocklist.conf` in your deployment folder: refused to every job, whatever list", rules: [
		"http_port 3128", ALLOWED, "acl SSL_ports port 443", "acl Safe_ports port 80", "acl CONNECT method CONNECT", LOCAL,
		"logformat pirefused %tS %>la %rm %>rd %>rP %Ss/%03>Hs", "acl refused http_status 403",
		"access_log stdio:/var/log/pi-egress/refused.log logformat=pirefused on-error=drop refused", "logfile_rotate 0",
		'acl blocked dstdomain -n "/etc/pi-dispatch/blocklist.conf"',
		"external_acl_type pi_job ttl=0 negative_ttl=0 cache=0 children-startup=0 children-max=8 queue-size=1024 %>la %DST /etc/pi-dispatch/private/endpoint-grant",
		"acl job_clear external pi_job pass", "acl job_host external pi_job jobhost",
		"http_access deny blocked", "http_access deny !job_clear", "http_access deny allowed to_host_local",
		"include /etc/pi-dispatch/private/private-endpoints.conf", "include /etc/pi-dispatch/model-endpoints.conf",
		"http_access deny CONNECT !SSL_ports", "http_access allow CONNECT allowed", "http_access deny !Safe_ports !CONNECT", "http_access allow allowed",
		"http_access deny !job_host", "http_access deny to_host_local", "http_access allow CONNECT SSL_ports", "http_access allow !CONNECT Safe_ports", "http_access deny all", "cache deny all",
	] },
	{ since: "5.10.0", says: "# ANY SITE (issue #1876). `anysite` answers OK where that job's grant says so and the destination is a name, not an address in any", rules: [
		"http_port 3128", ALLOWED, "acl SSL_ports port 443", "acl Safe_ports port 80", "acl CONNECT method CONNECT", LOCAL,
		"logformat pirefused %tS %>la %rm %>rd %>rP %Ss/%03>Hs", "acl refused http_status 403",
		"access_log stdio:/var/log/pi-egress/refused.log logformat=pirefused on-error=drop refused", "logfile_rotate 0",
		'acl blocked dstdomain -n "/etc/pi-dispatch/blocklist.conf"',
		"external_acl_type pi_job ttl=0 negative_ttl=0 cache=0 children-startup=0 children-max=8 queue-size=1024 %>la %DST /etc/pi-dispatch/private/endpoint-grant",
		"acl job_clear external pi_job pass", "acl job_host external pi_job jobhost", "acl job_any external pi_job anysite",
		"acl own_network dst 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 168.63.129.16/32 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3",
		"acl own_network dst ::/96 ::ffff:0:0:0/96 64:ff9b::/32 100::/8 200::/7 400::/6 800::/5 1000::/4 2001::/23 2001:db8::/32 2002::/16 3fff::/20 4000::/2 8000::/1",
		"acl known_address dst 0.0.0.0/0 ::/0", "acl mark_any annotate_transaction pi_any=1", "acl any_site note pi_any 1",
		"access_log stdio:/var/log/pi-egress/reached.log logformat=pirefused on-error=drop any_site",
		"http_access deny blocked", "http_access deny !job_clear", "http_access deny allowed to_host_local",
		"include /etc/pi-dispatch/private/private-endpoints.conf", "include /etc/pi-dispatch/model-endpoints.conf",
		"http_access deny CONNECT !SSL_ports", "http_access allow CONNECT allowed", "http_access deny !Safe_ports !CONNECT", "http_access allow allowed",
		"http_access deny !job_host !job_any", "http_access deny to_host_local", "http_access deny !job_host mark_any own_network", "http_access allow CONNECT SSL_ports", "http_access allow !CONNECT Safe_ports", "http_access deny all",
		"tcp_outgoing_address 127.0.0.1 any_site own_network", "tcp_outgoing_address ::1 any_site own_network",
		"tcp_outgoing_address 127.0.0.1 any_site !known_address", "tcp_outgoing_address ::1 any_site !known_address", "cache deny all",
	] },
]);
/** A shipped directive that a later release wrote another way: where the first stood, the second stands. */
const REWRITTEN = Object.freeze({ [OLD_ALLOWED]: ALLOWED });
/** The last of the two blocks that come before every allow: no access rule of an operator's goes ahead of it. */
const BLOCKS_END = "http_access deny !job_clear";
const isRule = (line) => /^(?:acl|http_access)\s/.test(line);
const directivesOf = (text) => text.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
const aclName = (line) => /^acl\s+(\S+)/.exec(line)?.[1] ?? null;

/** Which of `rules` are not in `lines` at their place: what is left of them once the longest run in order is taken out. */
function outOfPlace(rules, lines) {
	const best = Array.from({ length: rules.length + 1 }, () => new Array(lines.length + 1).fill(0));
	for (let i = rules.length - 1; i >= 0; i -= 1) for (let j = lines.length - 1; j >= 0; j -= 1) best[i][j] = rules[i] === lines[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
	const gone = [], at = new Set();
	for (let i = 0, j = 0; i < rules.length;) {
		if (j < lines.length && rules[i] === lines[j]) { at.add(j); i += 1; j += 1; } else if (j < lines.length && best[i][j + 1] >= best[i + 1][j]) j += 1; else { gone.push(rules[i]); i += 1; }
	}
	return { gone, at };
}

/**
 * The shipped rules with an operator's own lines in them: `{ text, own, fresh, gone }`, `own` how many directives are theirs, `fresh` and
 * `gone` the `acl` and `http_access` lines that come and go; or `{ yours }`, the shipped directives an operator took out, changed or
 * moved; `{ unknown: true }`; `{ unplaced: true }`.
 */
export function rulesWithOwnLines(current, packaged, shapes = SHIPPED_RULES) {
	const raws = current.replace(/\r\n/g, "\n").split("\n");
	const said = new Set(raws.map((l) => l.trim()));
	const base = shapes.findLast((shape) => said.has(shape.says));
	const lines = directivesOf(current);
	// A line that goes on in the next, and a part that holds only sometimes, are not read here.
	if (!base || lines.some((l) => l.endsWith("\\") || /^(?:if|else|endif)\b/.test(l))) return { unknown: true };
	const { gone: yours, at: shipped } = outOfPlace(base.rules, lines);
	if (yours.length > 0) return { yours };
	const now = directivesOf(packaged);
	// A name of the operator's that the new rules now give something else would be one rule of two meanings.
	const names = new Set(now.filter((l) => !base.rules.includes(l) && !Object.values(REWRITTEN).includes(l)).map(aclName).filter(Boolean));
	const out = packaged.split("\n");
	const indexOf = (line) => out.findIndex((l) => l.trim() === line);
	const put = new Map();
	let anchor = null;
	let comments = [];
	let own = 0, n = -1;
	for (const raw of raws) {
		const line = raw.trim();
		if (line === "") { comments = []; continue; }
		if (line.startsWith("#")) { comments.push(raw); continue; }
		n += 1;
		if (shipped.has(n)) { anchor = REWRITTEN[line] ?? line; comments = []; continue; }
		let at = anchor === null ? -1 : indexOf(anchor);
		if (at < 0 || names.has(aclName(line))) return { unplaced: true };
		let behind = anchor;
		if (/^(?:http_access|include)\s/.test(line) && indexOf(BLOCKS_END) > at) { behind = BLOCKS_END; at = indexOf(BLOCKS_END); }
		const added = [...comments, raw];
		out.splice(at + 1 + (put.get(behind) ?? 0), 0, ...added);
		put.set(behind, (put.get(behind) ?? 0) + added.length);
		comments = [];
		own += 1;
	}
	return { text: out.join("\n"), own, fresh: now.filter((l) => isRule(l) && !base.rules.includes(l)), gone: base.rules.filter((l) => isRule(l) && !now.includes(l)) };
}

/** How many directives `a` holds that `b` does not. */
function missing(a, b) {
	const there = new Set(directivesOf(b));
	return directivesOf(a).filter((l) => !there.has(l)).length;
}

/**
 * The two operations. `bins` are the runtimes whose venue has a proxy here, `jobs()` the running jobs as a restart's plan lists
 * them (`{ rows, jobs, jobsMore }`), `lock()` the deployment's setup lock. Every dependency is injected.
 */
export function makeProxyOperations({ host, dir, home = homedir(), armed, proxy, bins = [], jobs = () => ({ rows: [], jobs: [], jobsMore: 0 }), lock = () => ({ release() {} }), fs = nodeFs, packaged = readPackagedProxyConf, run = runWithInput, spawnFn = nodeSpawn, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = () => {} }) {
	const command = (bin, args, input = "", timeoutMs = COMMAND_MS) => run(spawnFn, bin, args, input, { timeoutMs });
	const confOf = (bin) => (bin === "podman" ? proxyConfCopyPath(home) : join(dir, "deploy", "egress-proxy.conf"));

	async function running() {
		const seen = await Promise.all(bins.map(async (bin) => ({ bin, answer: await command(bin, ["ps", "--filter", `name=${proxy}`, "--filter", "status=running", "--format", "{{.Names}}"]) })));
		if (seen.some(({ answer }) => answer.code !== 0)) return null;
		return seen.filter(({ answer }) => String(answer.stdout).split("\n").some((name) => name.trim() === proxy)).map(({ bin }) => bin);
	}
	async function upHere() {
		if (!armed) return refused("egress-off");
		if (bins.length === 0) return refused("gateway-egress");
		const proxies = await running();
		if (proxies === null) return refused("unavailable");
		return proxies.length === 0 ? refused("proxy-not-running") : { proxies };
	}
	const parses = async (bin, text) => {
		const args = text === null ? ["exec", proxy, "squid", "-k", "parse"] : ["exec", "-i", proxy, "sh", "-c", "f=/tmp/.pi-dispatch-rules.$$; cat > $f && squid -k parse -f $f; c=$?; rm -f $f; exit $c"];
		const got = await command(bin, args, text ?? "");
		return got.code === 0 ? null : got.code === null ? "unavailable" : "egress-rules-refused";
	};

	async function reloadPlan() {
		const up = await upHere();
		if (up.state) return up;
		return { plan: { proxies: up.proxies }, digest: hash({ op: "proxy-reload", host, proxies: up.proxies }) };
	}
	async function rulesPlan() {
		const up = await upHere();
		if (up.state) return up;
		const files = [];
		let want;
		try { want = String(packaged()); } catch { return refused("unavailable"); }
		for (const bin of up.proxies) {
			const path = confOf(bin);
			let text;
			try {
				if (!fs.lstatSync(path).isFile()) return refused("egress-file-unwritable");
				text = fs.readFileSync(path, "utf8");
			} catch { return refused("egress-file-unwritable"); }
			const next = rulesWithOwnLines(text, want);
			if (next.unknown) return refused("proxy-rules-unknown");
			if (next.unplaced) return refused("proxy-lines-unplaced");
			if (next.yours) return refused("proxy-rules-yours", { plan: { proxies: [bin], own: 0, added: 0, removed: 0, fresh: [], gone: [], yours: next.yours, jobs: [], jobsMore: 0 } });
			files.push({ bin, path, text, next: next.text, own: next.own, fresh: next.fresh, gone: next.gone, added: missing(next.text, text), removed: missing(text, next.text) });
		}
		const changed = files.filter((f) => f.next !== f.text);
		const most = (key) => Math.max(0, ...files.map((f) => f[key]));
		const all = (key) => [...new Set(changed.flatMap((f) => f[key]))];
		const cut = changed.length === 0 ? { rows: [], jobs: [], jobsMore: 0 } : jobs();
		const plan = { proxies: changed.map((f) => f.bin), own: most("own"), added: most("added"), removed: most("removed"), fresh: all("fresh"), gone: all("gone"), yours: [], jobs: cut.jobs, jobsMore: cut.jobsMore };
		if (changed.length === 0) return { state: "unchanged", reason: "ready", plan };
		for (const f of changed) {
			const why = await parses(f.bin, f.next);
			if (why !== null) return refused(why, { plan });
		}
		return { plan, changed, digest: hash({ op: "proxy-rules", host, files: changed.map((f) => [f.bin, hash(f.text), hash(f.next)]), jobs: cut.rows.map((r) => r.raw ?? r.id).sort() }) };
	}
	const answer = (got) => (got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan });

	/** Started again and still up a moment later: squid that cannot read its rules is gone within a second. */
	async function restart(bin) {
		const args = bin === "podman" ? ["systemctl", ["--user", "restart", QUADLET_FILES.proxy.unit]] : ["docker", ["restart", "--time", "2", proxy]];
		if ((await command(args[0], args[1], "", RESTART_MS)).code !== 0) return false;
		for (let i = 0; i < 20; i += 1) {
			await sleep(500);
			if ((await command(bin, ["exec", proxy, "squid", "-k", "check"])).code === 0) return true;
		}
		return false;
	}

	/** Runs `act(got)` under the setup lock with a plan taken again there and held to `expected`. */
	async function bound(planner, expected, act) {
		const held = lock();
		if (held?.refusal) return refused(held.refusal);
		try {
			const got = await planner();
			if (got.state) return got;
			return got.digest === expected ? await act(got) : refused("plan-stale");
		} finally {
			held?.release?.();
		}
	}

	return {
		"proxy-reload": {
			plan: async () => answer(await reloadPlan()),
			apply: (_input, expected) => bound(reloadPlan, expected, async (got) => {
				for (const bin of got.plan.proxies) {
					const why = await parses(bin, null);
					if (why !== null) return refused(why);
				}
				const read = await Promise.all(got.plan.proxies.map((bin) => command(bin, reloadArgs(proxy, Number.NaN))));
				const failed = read.some((r) => r.code !== 0);
				return failed ? { state: "partial", reason: "egress-reload-failed", effects: [], plan: got.plan } : { state: "applied", reason: "ready", effects: ["reload-egress"], plan: got.plan };
			}),
		},
		"proxy-rules": {
			plan: async () => answer(await rulesPlan()),
			apply: (_input, expected) => bound(rulesPlan, expected, async (got) => {
				let written = 0;
				for (const f of got.changed) {
					const done = replaceProxyConfCopy({ path: f.path, text: f.next, fs, now });
					if (!done.ok) return written === 0 ? refused("egress-file-unwritable") : { state: "partial", reason: "egress-file-unwritable", effects: ["replace-proxy-rules", "restart-proxy"], plan: got.plan };
					if (!(await restart(f.bin))) {
						// The rules it ran on are put back and it starts on them: no job here has a network until it does.
						const back = replaceProxyConfCopy({ path: f.path, text: f.text, fs, now: () => now() + 1000 * (written + 1) });
						const up = back.ok && (await restart(f.bin));
						log("proxy_rules_put_back", { runtime: f.bin, up });
						return { state: "partial", reason: up ? "egress-rules-refused" : "proxy-not-running", effects: ["restart-proxy"], plan: got.plan };
					}
					written += 1;
				}
				log("proxy_rules_replaced", { proxies: written, own: got.plan.own });
				return { state: "applied", reason: "ready", effects: ["replace-proxy-rules", "restart-proxy"], plan: got.plan };
			}),
		},
	};
}
