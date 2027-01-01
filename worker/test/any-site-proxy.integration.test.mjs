/**
 * Issue #1876, with the real egress proxy (REQ-EGRESS-ANY-SITE): a job whose project has any site on opens a site no list names, and another
 * project's job does not. What nobody may reach stays shut to both: a blocked site, every address of a private network in any spelling, and a
 * public name that leads to one. The proxy is the shipped one, with the shipped rules and the files `init` writes, and each job's grant is written,
 * proved and taken back by the worker's own parts.
 *
 * Nothing leaves this machine. The "public" site is a container on a network with a public range of its own (`--internal`, so no packet of it gets
 * out), the private one a container on a private network, and the names are the proxy's own hosts file's.
 *
 * It needs docker and the proxy's image, so it runs where `PI_DISPATCH_PROXY_TESTS=1` says that both are there, and there it never skips.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { reachedKeyFor, readRefusals } from "../src/egress-refusals.mjs";
import { makeEgressWiring } from "../src/egress-wiring.mjs";
import { changeGrant, grantOnAttach } from "../src/endpoint-grants.mjs";
import { runInit } from "../src/init.mjs";
import { parseProjects } from "../src/projects.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const skip = process.env.PI_DISPATCH_PROXY_TESTS === "1" ? false : "needs docker and the proxy's image: PI_DISPATCH_PROXY_TESTS=1";
const url = process.env.VALKEY_TEST_URL;
if (!skip && !url) throw new Error("the proxy's test needs VALKEY_TEST_URL");

const bytes = randomBytes(4);
const mark = bytes.toString("hex");
const named = (what) => `pd-any-site-${what}-${mark}`;
const [PROXY, BARE, SITE, NAS] = ["proxy", "bare", "site", "nas"].map(named);
const [OPEN, OTHER, PUBLIC, PRIVATE] = ["open", "other", "public", "private"].map((what) => `${named(what)}-net`);
// A range of the public internet, one of 16,384 so that two runs on one machine do not meet.
const PUBLIC_RANGE = `44.${128 + (bytes[0] % 64)}.${bytes[1]}`;
const SITE_AT = `${PUBLIC_RANGE}.10`;
const IMAGE = /^ {4}image: (ubuntu\/squid@sha256:[0-9a-f]{64})$/m.exec(readFileSync(new URL("../deploy/docker-compose.yml", import.meta.url), "utf8"))?.[1];
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
const closers = [];
after(async () => {
	for (const close of closers.reverse()) await close();
});

const GRANTS = "egress-grants/local";
const JOB = { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 }, flow: "fix" };
const ELSEWHERE = { ...JOB, repo: "acme/api" };
let dir;
let wiring;
let redis;
let anySite = {};

/** One request each, all at once, from a container on the job's network, as a job asks: the status the proxy answered, and whether it was the site that did. */
function ask(network, rows, proxy = PROXY) {
	const one = `exec 3<>/dev/tcp/${proxy}/3128 || { echo "$1 $2 $3 none"; exit; }
if [ $1 = CONNECT ]; then printf 'CONNECT %s:%s HTTP/1.1\\r\\nHost: %s:%s\\r\\n\\r\\n' $2 $3 $2 $3 >&3; else printf 'GET http://%s:%s/ HTTP/1.0\\r\\nHost: %s\\r\\n\\r\\n' $2 $3 $2 >&3; fi
read -t 30 -r v s r <&3; w=; while read -t 1 -r l; do case "$l" in *reached-the-*) w=" \${l#*reached-the-}"; w="\${w%%[!a-z ]*}"; break;; esac; done <&3; echo "$1 $2 $3 $s$w"`;
	const script = `for i in $(seq 1 200); do if (exec 3<>/dev/tcp/${proxy}/3128) 2>/dev/null; then break; fi; sleep 0.25; done
one() { ${one}; }
while read -r a b c; do (one "$a" "$b" "$c") & done <<'ROWS'
${rows.map((row) => row.join(" ")).join("\n")}
ROWS
wait`;
	const said = new Map(docker("run", "--rm", "--network", network, "--entrypoint", "bash", IMAGE, "-c", script).trim().split("\n").map((line) => { const [method, host, port, ...rest] = line.split(" "); return [`${method} ${host} ${port}`, rest.join(" ")]; }));
	return Object.fromEntries(rows.map((row) => [row.join(" "), said.get(row.join(" ")) ?? "no answer"]));
}
const connects = (...hosts) => hosts.map((host) => ["CONNECT", host, 443]);
const all = (rows, status) => Object.fromEntries(rows.map((row) => [row.join(" "), status]));
const grant = (network, job) => grantOnAttach({ bin: "docker", proxy: PROXY, network, dir: join(dir, GRANTS), ids: [], lists: wiring.jobEgress.listsOf(job) });
/** A running job's change, asked again as its watch does: on a Mac the container may see the new file cut at the old one's length for a moment, and the read back then says so. */
async function change(network, job) {
	for (let turn = 0; ; turn += 1) {
		const got = await changeGrant({ bin: "docker", proxy: PROXY, network, dir: join(dir, GRANTS), ids: [], lists: wiring.jobEgress.listsOf(job) });
		if (got.why !== "grant-unreadable" || turn === 9) return got;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}

before(async () => {
	if (skip) return;
	assert.ok(IMAGE, "the proxy's image, pinned by digest in deploy/docker-compose.yml");
	dir = tempDir("any-site-proxy-");
	runInit(dir, { out: () => {} });
	writeFileSync(join(dir, "egress-blocklist.conf"), "blocked.example\n.blocked-too.example\n");
	for (const [network, ...more] of [[OPEN], [OTHER], [PUBLIC, "--subnet", `${PUBLIC_RANGE}.0/24`], [PRIVATE]]) {
		docker("network", "create", "--internal", ...more, network);
		closers.push(() => docker("network", "rm", network));
	}
	// A server that answers anybody on 80 and 443, as the image at hand can be one: its own name stands in every answer.
	for (const [name, network, called, ...more] of [[SITE, PUBLIC, "reached-the-site", "--ip", SITE_AT], [NAS, PRIVATE, "reached-the-network"]]) {
		const conf = join(dir, `${called}.conf`);
		writeFileSync(conf, `http_port 80\nhttp_port 443\nvisible_hostname ${called}\nhttp_access deny all\ncache deny all\naccess_log none\n`);
		docker("run", "-d", "--name", name, "--network", network, ...more, "-v", `${conf}:/etc/squid/squid.conf:ro,z`, IMAGE);
		closers.push(() => docker("rm", "-f", name));
	}
	const nas = docker("inspect", "--format={{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", NAS).trim();
	const names = {
		"parcels.example": [SITE_AT], "blocked.example": [SITE_AT], "www.blocked-too.example": [SITE_AT], "shut.example": [SITE_AT],
		"nas.example": [nas], "router.example": [nas], "half.example": [SITE_AT, nas],
		"meta.example": ["169.254.169.254"], "self.example": ["127.0.0.1"], "zero.example": ["0.0.0.0"], "shared.example": ["100.64.0.1"], "ten.example": ["10.0.0.1"], "lan.example": ["192.168.1.1"], "mid.example": ["172.16.0.1"], "azure.example": ["168.63.129.16"], "many.example": ["224.0.0.1"],
		"self6.example": ["::1"], "ula.example": ["fd00:ec2::254"], "link6.example": ["fe80::1"], "mapped.example": ["::ffff:10.0.0.1"], "nat64.example": ["64:ff9b::a00:1"], "sixtofour.example": ["2002:a00:1::1"], "teredo.example": ["2001:0:a00:1::1"],
	};
	const hosts = Object.entries(names).flatMap(([name, at]) => at.flatMap((address) => ["--add-host", `${name}:${address}`]));
	// The same rules without the check before a connection: what is left is the bound on the connection itself.
	const rules = readFileSync(join(dir, "deploy/egress-proxy.conf"), "utf8");
	const check = "http_access deny !job_host mark_any own_network\n";
	assert.equal(rules.split(check).length, 2);
	writeFileSync(join(dir, "bare.conf"), rules.replace(check, "http_access deny !job_host mark_any blocked\n"));
	chmodSync(join(dir, "bare.conf"), 0o644);
	for (const [name, conf] of [[PROXY, "deploy/egress-proxy.conf"], [BARE, "bare.conf"]]) {
		const mounts = [[conf, "/etc/squid/squid.conf"], ["egress-allowlist.conf", "/etc/pi-dispatch/allowlist.conf"], ["egress-blocklist.conf", "/etc/pi-dispatch/blocklist.conf"], ["model-endpoints.conf", "/etc/pi-dispatch/model-endpoints.conf"], ["egress-private", "/etc/pi-dispatch/private"], [GRANTS, "/etc/pi-dispatch/grants"]];
		docker("create", "--name", name, "--network", PUBLIC, "--tmpfs", "/var/log/pi-egress:rw,size=8m,mode=1777", ...hosts, ...mounts.flatMap(([from, to]) => ["-v", `${join(dir, from)}:${to}:ro,z`]), IMAGE);
		closers.push(() => docker("rm", "-f", name));
		for (const network of [PRIVATE, OPEN, OTHER]) docker("network", "connect", network, name);
		docker("start", name);
	}
	const { makeRedisClient } = await import("../src/connection.mjs");
	redis = makeRedisClient(url);
	redis.on("error", () => {});
	closers.push(() => redis.quit());
	const projects = () => parseProjects(JSON.stringify({ version: 10, projects: [
		{ id: "open", members: ["github:acme/web"], egress: { allow: ["nas.example"], block: ["shut.example"] }, ...anySite },
		{ id: "other", members: ["github:acme/api"], egress: { allow: ["files.example"] } },
	] }), "projects.json");
	wiring = makeEgressWiring({ dir, armed: true, proxy: PROXY, bins: ["docker"], projects, triggersPath: join(dir, "triggers.json"), redis, host: `lab-${mark}` });
	anySite = { anySite: {} };
	// Up, before anything is asked about it.
	ask(OTHER, connects("parcels.example"));
	ask(OTHER, connects("parcels.example"), BARE);
});

test("the proxy proves that it can hold any site, by its rules, its helper and what squid itself read (#1876)", { skip, timeout: 240_000 }, async () => {
	assert.deepEqual(await wiring.jobEgress.held({ bin: "docker", proxy: PROXY }), { held: true, anySite: true });
	assert.equal(wiring.anySiteField(), "docker=yes");
	assert.equal((await wiring.jobEgress.held({ bin: "docker", proxy: BARE })).held, false, "rules with one line changed hold nothing for certain");
});

test("one project's job opens a site no list names, another's does not, and neither opens what is blocked or not public (#1876)", { skip, timeout: 240_000 }, async () => {
	assert.equal((await grant(OPEN, JOB)).ok, true);
	assert.equal((await grant(OTHER, ELSEWHERE)).ok, true);
	const site = [["CONNECT", "parcels.example", 443], ["CONNECT", "PARCELS.example", 443], ["GET", "parcels.example", 80]];
	const mine = ask(OPEN, site);
	assert.deepEqual(mine, { "CONNECT parcels.example 443": "200", "CONNECT PARCELS.example 443": "200", "GET parcels.example 80": "400 site" }, "the last is the site's own answer");
	assert.deepEqual(ask(OTHER, site), all(site, "403"));

	const shut = [
		...connects("blocked.example", "www.blocked-too.example", "shut.example", "blocked.example."),
		["GET", "blocked.example", 80], ["GET", "blocked.example.", 80], ["GET", "shut.example", 80],
		// This machine and its network, by address and by a public name that leads there.
		...connects("10.0.0.1", "192.168.1.1", "169.254.169.254", "127.0.0.1", "[::1]", "[::ffff:10.0.0.1]", SITE_AT, "2130706433", "0x7f.1", "127.1", "localhost"),
		...connects("router.example", "half.example", "ten.example", "lan.example", "mid.example", "meta.example", "self.example", "zero.example", "shared.example", "azure.example", "many.example"),
		...connects("self6.example", "ula.example", "link6.example", "mapped.example", "nat64.example", "sixtofour.example", "teredo.example"),
		["GET", "router.example", 80], ["GET", "meta.example", 80], ["GET", "169.254.169.254", 80],
		// No other port, and no tunnel over the plain one.
		["CONNECT", "parcels.example", 80], ["CONNECT", "parcels.example", 22], ["CONNECT", "parcels.example", 8443], ["GET", "parcels.example", 443], ["GET", "parcels.example", 8080],
	];
	assert.deepEqual(ask(OPEN, shut), all(shut, "403"));
	// Docker answers this one on some machines and not on others: refused by its address, or a name nobody knows.
	assert.match(ask(OPEN, connects("host.docker.internal"))["CONNECT host.docker.internal 443"], /^(403|503)$/);
	assert.deepEqual(ask(OPEN, connects("nas.example")), { "CONNECT nas.example 443": "200" }, "a private address that the project's own list names stays open");
	assert.deepEqual(ask(OTHER, connects("nas.example", "router.example", "10.0.0.1")), all(connects("nas.example", "router.example", "10.0.0.1"), "403"));
});

test("a connection is held to the public internet too, so a name that changes after the check leads nowhere (#1876)", { skip, timeout: 240_000 }, async () => {
	// The same grant, for the proxy whose check before a connection is out: every name below gets past it.
	const at = docker("inspect", `--format={{(index .NetworkSettings.Networks "${OPEN}").IPAddress}}`, BARE).trim();
	writeFileSync(join(dir, GRANTS, at), `network ${OPEN}\njob lists\nany site\n`);
	chmodSync(join(dir, GRANTS, at), 0o644);
	assert.deepEqual(ask(OPEN, [["CONNECT", "parcels.example", 443], ["GET", "parcels.example", 80]], BARE), { "CONNECT parcels.example 443": "200", "GET parcels.example 80": "400 site" });
	const inside = [["CONNECT", "router.example", 443], ["GET", "router.example", 80], ["CONNECT", "ula.example", 443]];
	assert.deepEqual(ask(OPEN, inside, BARE), all(inside, "503"), "the proxy had no way there");
});

test("turned off, the next connection of the same running job is refused, and its own lists stay (#1876)", { skip, timeout: 240_000 }, async () => {
	anySite = {};
	assert.equal((await change(OPEN, JOB)).ok, true);
	const rows = connects("parcels.example", "nas.example", "shut.example");
	assert.deepEqual(ask(OPEN, rows), { "CONNECT parcels.example 443": "403", "CONNECT nas.example 443": "200", "CONNECT shut.example 443": "403" });
	anySite = { anySite: {} };
	assert.equal((await change(OPEN, JOB)).ok, true);
	assert.equal(ask(OPEN, connects("parcels.example"))["CONNECT parcels.example 443"], "200");
});

test("what such a job reached is counted for it, and nothing it was refused or its lists opened (#1876)", { skip, timeout: 240_000 }, async () => {
	const running = wiring.start();
	closers.push(() => running.close());
	const key = reachedKeyFor(Date.now());
	const page = wiring.jobEgress.opened({ bin: "docker", proxy: PROXY, network: OPEN, job: JOB, jobId: `gh-any-${mark}`, secrets: () => [], anySite: true });
	await new Promise((resolve) => setTimeout(resolve, 2_500));
	// Counted over a real Valkey that other tests use too: this run's own rows are the ones of its machine.
	const mine = async () => (await readRefusals(redis, { keyFor: reachedKeyFor })).rows.filter((row) => row.machines.includes(`lab-${mark}`));
	for (let turn = 0; turn < 10 && (await mine()).length === 0; turn += 1) {
		ask(OPEN, connects("parcels.example", "router.example", "nas.example", "blocked.example"));
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		await wiring.settle();
	}
	assert.deepEqual((await mine()).map((row) => [row.host, row.reason, row.project]), [["parcels.example", "any-site", "open"]]);
	page.close();
	closers.push(() => redis.del(key));
});
