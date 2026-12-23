/**
 * This machine's egress proxy, asked by a person (issue #1361, INT-HOST-REQUESTS, REQ-EGRESS-ALLOWLIST): `proxy-reload` has it
 * read its rules and lists again, `proxy-rules` puts the rules this release ships in place of this folder's copy.
 *
 * A RELOAD ENDS NOTHING (OQ-062, measured): `squid -k reconfigure` keeps every open connection. NEW RULES RESTART THE PROXY: the
 * file is mounted by itself, so a rename over it is seen only by a container that starts again, and that ends the tunnels of the
 * jobs that run. So their plan names those jobs, and its digest binds them.
 *
 * AN OPERATOR'S OWN LINES STAY. `SHIPPED_DIRECTIVES` is every directive any release shipped; a directive that is not in it is
 * the operator's. Each goes back behind the shipped directive it stood behind, with the comment lines right above it, since squid
 * reads its rules in order. One whose place is gone is not guessed at: nothing is written (`proxy-lines-unplaced`), and
 * `pi-dispatch up` shows both files. The old file stays beside the new one (`replaceProxyConfCopy`).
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

/** Every directive a release of pi-dispatch shipped in `deploy/egress-proxy.conf`. A release that changes one adds the new line. */
export const SHIPPED_DIRECTIVES = Object.freeze([
	"access_log stdio:/var/log/pi-egress/refused.log logformat=pirefused on-error=drop refused",
	"acl allowed dstdomain -n \"/etc/pi-dispatch/allowlist.conf\"",
	"acl allowed dstdomain \"/etc/pi-dispatch/allowlist.conf\"",
	"acl blocked dstdomain -n \"/etc/pi-dispatch/blocklist.conf\"",
	"acl CONNECT method CONNECT",
	"acl job_clear external pi_job pass",
	"acl job_host external pi_job jobhost",
	"acl refused http_status 403",
	"acl Safe_ports port 80",
	"acl SSL_ports port 443",
	"acl to_host_local dst 127.0.0.0/8 0.0.0.0/32 169.254.0.0/16 10.0.2.2/32 ::1 ::/128 fe80::/10",
	"cache deny all",
	"external_acl_type pi_job ttl=0 negative_ttl=0 cache=0 children-startup=0 children-max=8 queue-size=1024 %>la %DST /etc/pi-dispatch/private/endpoint-grant",
	"http_access allow !CONNECT Safe_ports",
	"http_access allow allowed",
	"http_access allow CONNECT allowed",
	"http_access allow CONNECT SSL_ports",
	"http_access deny !job_clear",
	"http_access deny !job_host",
	"http_access deny !Safe_ports !CONNECT",
	"http_access deny all",
	"http_access deny allowed to_host_local",
	"http_access deny blocked",
	"http_access deny CONNECT !SSL_ports",
	"http_access deny to_host_local",
	"http_port 3128",
	"include /etc/pi-dispatch/model-endpoints.conf",
	"include /etc/pi-dispatch/private/private-endpoints.conf",
	"logfile_rotate 0",
	"logformat pirefused %tS %>la %rm %>rd %>rP %Ss/%03>Hs",
]);
/** A shipped directive that a later release wrote another way: where the first stood, the second stands. */
const REWRITTEN = Object.freeze({ 'acl allowed dstdomain "/etc/pi-dispatch/allowlist.conf"': 'acl allowed dstdomain -n "/etc/pi-dispatch/allowlist.conf"' });

/**
 * The shipped rules with an operator's own lines in them: `{ text, own }`, `own` how many directives are theirs, or `{ unplaced }`.
 */
export function rulesWithOwnLines(current, packaged) {
	const shipped = new Set(SHIPPED_DIRECTIVES);
	const out = packaged.split("\n");
	// Where the next own line goes: right behind the last shipped directive before it.
	let anchor = null;
	let comments = [];
	let own = 0;
	for (const raw of current.replace(/\r\n/g, "\n").split("\n")) {
		const line = raw.trim();
		if (line === "" ) { comments = []; continue; }
		if (line.startsWith("#")) { comments.push(raw); continue; }
		if (shipped.has(line)) { anchor = { line: REWRITTEN[line] ?? line, after: 0 }; comments = []; continue; }
		const at = anchor === null ? -1 : out.findIndex((l) => l.trim() === anchor.line);
		if (at < 0) return { unplaced: true };
		const lines = [...comments, raw];
		out.splice(at + 1 + anchor.after, 0, ...lines);
		anchor.after += lines.length;
		comments = [];
		own += 1;
	}
	return { text: out.join("\n"), own };
}

/** How many directives `a` holds that `b` does not. */
function missing(a, b) {
	const of = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
	const there = new Set(of(b));
	return of(a).filter((l) => !there.has(l)).length;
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
			if (next.unplaced) return refused("proxy-lines-unplaced");
			files.push({ bin, path, text, next: next.text, own: next.own, added: missing(next.text, text), removed: missing(text, next.text) });
		}
		const changed = files.filter((f) => f.next !== f.text);
		const most = (key) => Math.max(0, ...files.map((f) => f[key]));
		const cut = changed.length === 0 ? { rows: [], jobs: [], jobsMore: 0 } : jobs();
		const plan = { proxies: changed.map((f) => f.bin), own: most("own"), added: most("added"), removed: most("removed"), jobs: cut.jobs, jobsMore: cut.jobsMore };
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
