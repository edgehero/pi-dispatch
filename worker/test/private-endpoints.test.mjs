import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_ADDRESSES, parseModelEndpoints } from "../src/model-endpoints.mjs";
import {
	EMPTY_PRIVATE_ENDPOINTS,
	GRANT_ACL_TYPE,
	GRANT_HELPER_TARGET,
	GRANTS_TARGET,
	PRIVATE_ENDPOINTS_VERSION,
	PRIVATE_INCLUDE_HEADER,
	REFUSED_PRIVATE_PORTS,
	RESIDENT_ACL_TYPE,
	RESIDENT_INCLUDE_LINES,
	endpointsOverlap,
	includeHasModelEndpoint,
	includeHasResidentRules,
	loadPrivateEndpoints,
	parsePrivateEndpoints,
	privateEndpointsPath,
	privateFolderInsideJobPathSentence,
	privateFoldersInsideJobPaths,
	renderPrivateInclude,
} from "../src/private-endpoints.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const tmp = () => tempDir("pi-private-endpoints-");
const wrap = (endpoints, version = 1) => JSON.stringify({ version, endpoints });
const parse = (endpoints, opts) => parsePrivateEndpoints(wrap(endpoints), "pe.json", opts);
const ep = (over = {}) => ({ id: "dev-board", host: "10.0.5.20", port: 22, ...over });
const HELPER = new URL("../../deploy/egress-endpoint-grant", import.meta.url);

// ── parse ──────────────────────────────────────────────────────────────────────────────────────────────

test("parsePrivateEndpoints normalises an endpoint; slots is optional and null when absent", () => {
	assert.deepEqual(parse([ep()]), [{ id: "dev-board", host: "10.0.5.20", port: 22, slots: null }]);
	assert.equal(parse([ep({ slots: 1 })])[0].slots, 1);
	assert.deepEqual(parse([]), []);
	assert.equal(PRIVATE_ENDPOINTS_VERSION, 1);
	assert.deepEqual(parsePrivateEndpoints(EMPTY_PRIVATE_ENDPOINTS, "pe.json"), [], "the scaffold parses");
});

test("parsePrivateEndpoints canonicalises hosts as model endpoints do (lower case, bracketed IPv6)", () => {
	assert.equal(parse([ep({ host: "Bench.LAN" })])[0].host, "bench.lan");
	assert.equal(parse([ep({ host: "fd00:0::2" })])[0].host, "[fd00::2]");
});

test("parsePrivateEndpoints refuses ports 80 and 443, naming why", () => {
	assert.deepEqual(REFUSED_PRIVATE_PORTS, [80, 443]);
	for (const port of REFUSED_PRIVATE_PORTS) {
		assert.throws(() => parse([ep({ port })]), (e) => e.piDispatchConfig === true && /cannot be private/.test(e.message) && /allowlist opens ports 80 and 443/.test(e.message));
	}
});

test("parsePrivateEndpoints refuses what a model endpoint refuses", () => {
	const refused = [
		[{ host: "localhost" }, /loopback/],
		[{ host: "127.0.0.1" }, /loopback/],
		[{ host: "bench.lan." }, /ends in a dot: write it without the dot/],
		[{ host: "bench.lan:22" }, /carries a port/],
		[{ port: 3128 }, /egress proxy's own port/],
		[{ port: 0 }, /port must be an integer/],
		[{ port: 70000 }, /port must be an integer/],
		[{ id: "Bench" }, /id must be/],
		[{ slots: 0 }, /slots must be an integer/],
		[{ slots: 65 }, /slots must be an integer/],
		[{ keyless: true }, /unknown key\(s\) "keyless"/],
	];
	for (const [over, re] of refused) assert.throws(() => parse([ep(over)]), re, JSON.stringify(over));
	assert.throws(() => parse([ep({ port: 6379 })], { valkeyPort: 6379 }), /job queue's/);
	assert.doesNotThrow(() => parse([ep({ port: 6379 })]));
});

test("parsePrivateEndpoints refuses a trailing dot without naming models.json", () => {
	assert.throws(() => parse([ep({ host: "bench.lan." })]), (e) => !/baseUrl|models\.json/.test(e.message));
});

test("parsePrivateEndpoints refuses duplicate ids, a duplicate pair, a newer file and unknown file keys", () => {
	assert.throws(() => parse([ep(), ep({ host: "10.0.5.21" })]), /duplicate id "dev-board"/);
	assert.throws(() => parse([ep(), ep({ id: "other" })]), /already declared as "dev-board"/);
	assert.throws(() => parsePrivateEndpoints(wrap([], 2), "pe.json"), /written by a newer pi-dispatch \(version 2; this build understands 1\)/);
	assert.throws(() => parsePrivateEndpoints(JSON.stringify({ version: 1, endpoints: [], extra: 1 }), "pe.json"), /unknown key\(s\) "extra"/);
	assert.throws(() => parsePrivateEndpoints("{", "pe.json"), /not valid JSON/);
	assert.throws(() => parsePrivateEndpoints(wrap(Array.from({ length: 65 }, (_, i) => ep({ id: `d${i}`, port: 1000 + i }))), "pe.json"), /more than 64/);
});

// ── load ───────────────────────────────────────────────────────────────────────────────────────────────

test("loadPrivateEndpoints: a missing default file is none; a missing named file or an empty name is refused", () => {
	const dir = tmp();
	assert.deepEqual(loadPrivateEndpoints({}, { cwd: dir }), []);
	assert.throws(() => loadPrivateEndpoints({ privateEndpointsFile: "nope.json" }, { cwd: dir }), /does not exist/);
	assert.throws(() => loadPrivateEndpoints({ privateEndpointsFile: "" }, { cwd: dir }), /set to an empty value/);
	writeFileSync(join(dir, "private-endpoints.json"), wrap([ep()]));
	assert.equal(loadPrivateEndpoints({}, { cwd: dir })[0].id, "dev-board");
	assert.deepEqual(privateEndpointsPath({ privateEndpointsFile: "x/p.json" }, dir), { path: join(dir, "x/p.json"), explicit: true });
	assert.throws(() => loadPrivateEndpoints({ valkeyUrl: "redis://127.0.0.1:22" }, { cwd: dir }), /job queue's/, "the queue's port comes from VALKEY_URL");
});

// ── across the two files ───────────────────────────────────────────────────────────────────────────────

test("endpointsOverlap refuses an id or a host and port in both files, and passes disjoint ones", () => {
	const model = parseModelEndpoints(JSON.stringify({ version: 1, endpoints: [{ id: "mac-ollama", host: "10.0.5.20", port: 11434, slots: 1 }] }), "me.json");
	assert.deepEqual(endpointsOverlap(model, parse([ep()])), []);
	assert.match(endpointsOverlap(model, parse([ep({ id: "mac-ollama" })]))[0], /both as a model endpoint and as a private endpoint/);
	assert.match(endpointsOverlap(model, parse([ep({ port: 11434 })]))[0], /both as model endpoint "mac-ollama", which every job may reach, and as private endpoint "dev-board"/);
});

// ── the include ────────────────────────────────────────────────────────────────────────────────────────

const DECLARED = [ep({ id: "zz-last", host: "fd00::2", port: 2222 }), ep({ slots: 1 }), ep({ id: "lab", host: "lab.lan", port: 8022 })];
const block = (id, host, port) => [
	"",
	`# ${id}`,
	`acl ppe_${id}_host dstdomain -n ${host}`,
	`acl ppe_${id}_port port ${port}`,
	`acl ppe_${id}_local dst ${LOCAL_ADDRESSES}`,
	`acl ppe_${id}_grant external pi_grant ${id}`,
	`http_access deny ppe_${id}_host ppe_${id}_port ppe_${id}_local`,
	`http_access allow CONNECT ppe_${id}_host ppe_${id}_port ppe_${id}_grant`,
	`http_access deny ppe_${id}_host ppe_${id}_port`,
];
// Issue #1136: the residents' static lines close every include, after every endpoint's own lines.
const GOLDEN = `${[PRIVATE_INCLUDE_HEADER, "", GRANT_ACL_TYPE, ...block("dev-board", "10.0.5.20", 22), ...block("lab", "lab.lan", 8022), ...block("zz-last", "[fd00::2]", 2222), "", ...RESIDENT_INCLUDE_LINES].join("\n")}\n`;

test("renderPrivateInclude: golden, sorted by id, the type defined once and first", () => {
	assert.equal(renderPrivateInclude(parse(DECLARED)), GOLDEN);
	assert.equal(renderPrivateInclude(parse([...DECLARED].reverse())), GOLDEN, "file order does not matter");
	const text = renderPrivateInclude(parse(DECLARED));
	assert.equal(text.split("external_acl_type pi_grant").length - 1, 1, "one definition: squid silently keeps the first of two");
	assert.ok(text.indexOf("external_acl_type pi_grant") < text.indexOf(" external pi_grant "), "defined before any use, or squid's parse dies");
	assert.ok(text.indexOf("external_acl_type pi_resident") < text.indexOf(" external pi_resident "), "the residents' type before its use too");
});

test("renderPrivateInclude of no endpoints is the header and the residents' static lines, and defines no endpoint grant type (#1136)", () => {
	assert.equal(renderPrivateInclude([]), `${PRIVATE_INCLUDE_HEADER}\n\n${RESIDENT_INCLUDE_LINES.join("\n")}\n`);
	assert.doesNotMatch(renderPrivateInclude([]), /external_acl_type pi_grant/);
});

test("the residents' static lines: from a resident's network, deny what is not a CONNECT, not to 443, or not to a listed host; cheap ACLs first, never per resident (#1136)", () => {
	assert.deepEqual(RESIDENT_INCLUDE_LINES.filter((l) => l.startsWith("http_access")), ["http_access deny !CONNECT pi_resident_net", "http_access deny !pi_resident_port pi_resident_net", "http_access deny pi_resident_net !pi_resident_host"]);
	assert.ok(RESIDENT_INCLUDE_LINES.includes("acl pi_resident_port port 443"));
	assert.ok(RESIDENT_INCLUDE_LINES.includes("acl pi_resident_net external pi_resident resident"));
	assert.ok(RESIDENT_INCLUDE_LINES.includes("acl pi_resident_host external pi_resident host"));
	for (const opt of ["ttl=0", "negative_ttl=0", "cache=0", "children-startup=0", "%>la", "%DST"]) assert.match(RESIDENT_ACL_TYPE, new RegExp(`(^| )${opt}( |$)`), opt);
	assert.ok(RESIDENT_ACL_TYPE.endsWith(` ${GRANT_HELPER_TARGET}`), "the same helper, one family");
	assert.ok(!RESIDENT_INCLUDE_LINES.some((l) => /allow/.test(l)), "they only deny: a resident is held to less, never given more");
	assert.equal(includeHasResidentRules(renderPrivateInclude([])), true);
	assert.equal(includeHasResidentRules(renderPrivateInclude(parse(DECLARED))), true);
	assert.equal(includeHasResidentRules(`${PRIVATE_INCLUDE_HEADER}\n`), false, "an include rendered before them");
	assert.equal(includeHasResidentRules(`${renderPrivateInclude([])}acl later something\n`), false, "they must close the include");
});

test("the helper type stores no answer and starts no helper before it is needed (pinned: either value brings back a fault)", () => {
	// cache=0 with ttl=0 and negative_ttl=0: squid 6.13 stores nothing, so no answer outlives its grant (external_acl.cc
	// maybeCacheable). children-startup=0: the "helpers crashing too rapidly" FATAL fires only below the startup count.
	for (const opt of ["ttl=0", "negative_ttl=0", "cache=0", "children-startup=0", "%>la"]) assert.match(GRANT_ACL_TYPE, new RegExp(`(^| )${opt}( |$)`), opt);
	assert.ok(GRANT_ACL_TYPE.endsWith(` ${GRANT_HELPER_TARGET}`));
});

test("renderPrivateInclude refuses anything that is not parser output", () => {
	assert.throws(() => renderPrivateInclude([{ id: "a\nb", host: "x", port: 22 }]), /bad id/);
	assert.throws(() => renderPrivateInclude([{ id: "a", host: "x y", port: 22 }]), /bad host/);
	assert.throws(() => renderPrivateInclude([{ id: "a", host: "x", port: 443 }]), /bad port/);
	assert.throws(() => renderPrivateInclude([{ id: "a", host: "x", port: 3128 }]), /bad port/);
});

// ── the shipped helper, run by bash as squid runs it ───────────────────────────────────────────────────

/** Run the shipped helper with its grants folder at `dir`: the script's fixed path rewritten, nothing else. */
function runHelper(dir, input) {
	const script = readFileSync(HELPER, "utf8");
	assert.match(script, new RegExp(`^grants=${GRANTS_TARGET}$`, "m"), "the helper reads the folder the proxy mounts");
	const res = spawnSync("bash", ["-c", script.replace(`grants=${GRANTS_TARGET}`, `grants=${dir}`)], { input, encoding: "utf8" });
	assert.equal(res.status, 0, res.stderr);
	return res.stdout.split("\n").filter((l, i, all) => i < all.length - 1);
}

test("the shipped helper is executable bash and answers OK only for a granted id at that address", () => {
	assert.equal(statSync(HELPER).mode & 0o111, 0o111, "mode 0755: squid execs it");
	assert.match(readFileSync(HELPER, "utf8"), /^#!\/bin\/bash\n/);
	const dir = tmp();
	writeFileSync(join(dir, "192.168.148.2"), "network pi-job-a-net\ndev-board\nlab\n");
	writeFileSync(join(dir, "fd07:b51a:cc66:d000::2"), "network pi-job-a-net\ndev-board\n");
	assert.deepEqual(
		runHelper(dir, ["192.168.148.2 dev-board", "192.168.148.2 lab", "192.168.148.2 other", "192.168.155.2 dev-board", "fd07:b51a:cc66:d000::2 dev-board", "192.168.148.2 network"].join("\n") + "\n"),
		["OK", "OK", "ERR", "ERR", "OK", "ERR"],
	);
});

test("the shipped helper answers the residents' questions: the marker at that address, and a listed host, case aside; never for a job's grant (#1136)", () => {
	const dir = tmp();
	writeFileSync(join(dir, "192.168.150.2"), "network pi-resident-triage-net\nresident triage\nhost api.github.com\nhost hooks.example.com\ndev-board\n");
	writeFileSync(join(dir, "192.168.148.2"), "network pi-job-a-net\ndev-board\nhost api.github.com\n");
	assert.deepEqual(
		runHelper(dir, [
			"192.168.150.2 0.0.0.0 resident",
			"192.168.150.2 api.github.com host",
			"192.168.150.2 API.GitHub.com host",
			"192.168.150.2 evil.example.com host",
			"192.168.150.2 dev-board",
			"192.168.148.2 0.0.0.0 resident",
			"192.168.148.2 api.github.com host",
			"192.168.155.2 api.github.com host",
			"192.168.150.2 api.github.com other",
			"192.168.150.2 api.github.com host extra",
		].join("\n") + "\n"),
		["OK", "OK", "OK", "ERR", "OK", "ERR", "ERR", "ERR", "ERR", "ERR"],
	);
});

test("the shipped helper answers ERR for malformed input, a symlink, a folder, and a file it cannot read whole", () => {
	const dir = tmp();
	writeFileSync(join(dir, "10.0.0.3"), "network n\ndev-board\n");
	symlinkSync(join(dir, "10.0.0.3"), join(dir, "10.0.0.4"));
	mkdirSync(join(dir, "10.0.0.5"));
	// Issue #1416: past 40,000 characters, empty, or cut off before its last newline, a file answers nothing, not even what it does say.
	writeFileSync(join(dir, "10.0.0.6"), `network n\ndev-board\n${"x".repeat(40_000)}\n`);
	const lines = ["../10.0.0.3 dev-board", "10.0.0.3 DEV-BOARD", "10.0.0.3 dev-board extra", "", "%2e%2e dev-board", "10.0.0.4 dev-board", "10.0.0.5 dev-board", "10.0.0.6 dev-board", "10.0.0.3/x dev-board", "10.0.0.3 dev-board"];
	assert.deepEqual(runHelper(dir, `${lines.join("\n")}\n`), ["ERR", "ERR", "ERR", "ERR", "ERR", "ERR", "ERR", "ERR", "ERR", "OK"]);
});

// Issue #1416: a job's own lists. The rules ask "is this host clear at this address" before any allow, and "is it the job's own" last.
const JOB_LISTS = "network pi-job-a-net\ndev-board\njob lists\nhost files.example.com\nhost .mirror.example\nblock ads.example.com\nblock .tracker.example\n";

test("the shipped helper answers a job's lists: a block refuses its host, an allow opens its own, case aside, at that address only (#1416)", () => {
	const dir = tmp();
	writeFileSync(join(dir, "192.168.148.2"), JOB_LISTS);
	const ask = (rows) => assert.deepEqual(runHelper(dir, `${rows.map(([q]) => q).join("\n")}\n`), rows.map(([, a]) => a), JSON.stringify(rows));
	ask([
		["192.168.148.2 api.github.com pass", "OK"],
		["192.168.148.2 ads.example.com pass", "ERR"],
		["192.168.148.2 ADS.Example.com pass", "ERR"],
		["192.168.148.2 x.ads.example.com pass", "OK"],
		["192.168.148.2 tracker.example pass", "ERR"],
		["192.168.148.2 a.b.tracker.example pass", "ERR"],
		["192.168.148.2 nottracker.example pass", "OK"],
		["192.168.148.2 ads.example.com. pass", "ERR"],
		["192.168.148.2 files.example.com. jobhost", "ERR"],
		["192.168.148.2 files.example.com jobhost", "OK"],
		["192.168.148.2 FILES.example.com jobhost", "OK"],
		["192.168.148.2 x.files.example.com jobhost", "ERR"],
		["192.168.148.2 a.mirror.example jobhost", "OK"],
		["192.168.148.2 ads.example.com jobhost", "ERR"],
		["192.168.148.2 api.github.com jobhost", "ERR"],
		["192.168.148.2 dev-board", "OK"],
		// A job's allow is never a resident's, and the marker is no endpoint.
		["192.168.148.2 files.example.com host", "ERR"],
		["192.168.148.2 0.0.0.0 resident", "ERR"],
		["192.168.148.2 job", "ERR"],
		["192.168.148.2 lists", "ERR"],
		["192.168.148.2 job lists", "ERR"],
	]);
	// Another job: no file, so clear, and nothing of its own.
	ask([["192.168.155.2 ads.example.com pass", "OK"], ["192.168.155.2 files.example.com jobhost", "ERR"]]);
	// A pattern in a request is a letter, never a match.
	ask([["192.168.148.2 * jobhost", "ERR"], ["192.168.148.2 files.example.co? jobhost", "ERR"], ["192.168.148.2 [f]iles.example.com jobhost", "ERR"]]);
});

test("the shipped helper calls no host clear where a file is there and cannot be read whole, so a block never lapses (#1416)", { skip: process.getuid?.() === 0 }, () => {
	const dir = tmp();
	const bad = { "10.0.0.1": "", "10.0.0.2": JOB_LISTS.slice(0, -1), "10.0.0.3": `${JOB_LISTS}${"x".repeat(40_000)}\n`, "10.0.0.4": JOB_LISTS };
	for (const [name, text] of Object.entries(bad)) writeFileSync(join(dir, name), text);
	chmodSync(join(dir, "10.0.0.4"), 0o000);
	symlinkSync(join(dir, "nowhere"), join(dir, "10.0.0.5"));
	mkdirSync(join(dir, "10.0.0.6"));
	for (const addr of ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6"]) {
		assert.deepEqual(runHelper(dir, `${addr} api.github.com pass\n${addr} files.example.com jobhost\n`), ["ERR", "ERR"], addr);
	}
	// A grant without lists, a job's or a resident's: clear, as before there were lists.
	writeFileSync(join(dir, "10.0.0.7"), "network n\ndev-board\n");
	assert.deepEqual(runHelper(dir, "10.0.0.7 api.github.com pass\n10.0.0.7 dev-board\n"), ["OK", "OK"]);
});

// ── where the folders lie ──────────────────────────────────────────────────────────────────────────────

test("privateFoldersInsideJobPaths judges each mounted leaf by its real path, sets a relative run root aside, refuses a symlink, and names the first a job can see", { skip: process.platform === "win32" }, () => {
	const dir = tmp();
	mkdirSync(join(dir, "egress-private"));
	mkdirSync(join(dir, "egress-grants", "local"), { recursive: true });
	const asked = [];
	const jobPaths = { cronFolders: ["/srv/jobs"], runRoots: ["/abs/root", "relative/root"] };
	const none = privateFoldersInsideJobPaths(dir, jobPaths, { inside: (path, paths, opts) => (asked.push([path, paths, opts]), null), realpath: (p) => `/real${p}` });
	assert.equal(none, null);
	assert.deepEqual(asked.map(([path]) => path), [`/real${join(dir, "egress-private")}`, `/real${join(dir, "egress-grants", "local")}`], "each existing leaf the proxy mounts; podman's is not there");
	assert.ok(asked.every(([, paths, opts]) => paths.cronFolders === jobPaths.cronFolders && opts.directory === true), "judged as folders");
	assert.deepEqual(asked[0][1].runRoots, ["/abs/root"], "a relative run root is set aside, as doctor and prepare-local do");
	const found = privateFoldersInsideJobPaths(dir, jobPaths, { inside: (path) => (path.endsWith(join("egress-grants", "local")) ? { kind: "cron-folder", path: "/srv/jobs" } : null), realpath: (p) => p });
	assert.deepEqual(found, { folder: "egress-grants/local", kind: "cron-folder", path: "/srv/jobs" });
	assert.match(privateFolderInsideJobPathSentence(found), /^egress-grants\/local\/ in the deployment folder lies inside a job path \(cron-folder "\/srv\/jobs"\) that a job container can see, so a job could grant itself any private endpoint;/);
	assert.match(privateFolderInsideJobPathSentence({ ...found, folder: "egress-private" }), /could replace the grant helper the egress proxy runs/);
	const linked = tmp();
	symlinkSync(tmp(), join(linked, "egress-private"));
	assert.deepEqual(privateFoldersInsideJobPaths(linked, jobPaths, { inside: () => assert.fail("a link is refused before it is resolved") }), { folder: "egress-private", link: true });
	assert.match(privateFolderInsideJobPathSentence({ folder: "egress-private", link: true }), /is a symlink, which whoever can write where the link lives could point elsewhere/);
	assert.equal(privateFoldersInsideJobPaths(tmp(), jobPaths, { inside: () => assert.fail("a folder that does not exist is not asked about") }), null);
	// A linked egress-grants/ is refused as itself: lstat of a leaf under it follows it.
	const parent = tmp();
	const target = tmp();
	mkdirSync(join(target, "local"));
	symlinkSync(target, join(parent, "egress-grants"));
	assert.deepEqual(privateFoldersInsideJobPaths(parent, jobPaths, { inside: () => assert.fail("a link is refused before it is resolved") }), { folder: "egress-grants", link: true });
});

test("privateFoldersInsideJobPaths finds a real cron folder at the deployment folder, through the real containment rule", { skip: process.platform === "win32" }, () => {
	const dir = realpathSync(tmp());
	mkdirSync(join(dir, "egress-grants", "local"), { recursive: true });
	assert.deepEqual(privateFoldersInsideJobPaths(dir, { cronFolders: [dir] }), { folder: "egress-grants/local", kind: "cron-folder", path: dir });
	assert.equal(privateFoldersInsideJobPaths(dir, { cronFolders: [realpathSync(tmp())] }), null, "a job path beside it holds nothing");
});

test("doctor's private endpoints line refuses what the boot refuses: an id in both files, the model file as the SERVICE reads it from .env", async () => {
	const { BOOT_FILES } = await import("../src/doctor.mjs");
	const row = BOOT_FILES.find((spec) => spec.key === "PI_PRIVATE_ENDPOINTS_FILE");
	const dir = tmp();
	writeFileSync(join(dir, ".env"), "PI_MODEL_ENDPOINTS_FILE=elsewhere/m.json\n");
	mkdirSync(join(dir, "elsewhere"));
	writeFileSync(join(dir, "elsewhere", "m.json"), JSON.stringify({ version: 1, endpoints: [{ id: "dev-board", host: "10.9.9.9", port: 11434, slots: 1 }] }));
	writeFileSync(join(dir, "private-endpoints.json"), wrap([ep()]));
	const io = { cwd: dir, readFileSync, existsSync: (p) => { try { statSync(p); return true; } catch { return false; } } };
	assert.throws(() => row.load(join(dir, "private-endpoints.json"), io, {}), /model-endpoints and private-endpoints disagree: id "dev-board" is declared both/);
	writeFileSync(join(dir, ".env"), "\n");
	assert.equal(row.load(join(dir, "private-endpoints.json"), io, {}).length, 1, "the default model file is absent: nothing to disagree with");
});

test("renderPrivateInclude with model endpoints: a granted CONNECT allow per model endpoint, before the residents' unchanged tail; no trailing deny, so a job falls through to the model include (#1219)", () => {
	const ollama = { id: "ollama", host: "host.docker.internal", port: 11434 };
	const vllm = { id: "a-vllm", host: "10.0.5.30", port: 8000 };
	const text = renderPrivateInclude([], { modelEndpoints: [ollama, vllm] });
	const lines = text.split("\n");
	assert.equal(lines.filter((l) => l === GRANT_ACL_TYPE).length, 1, "the grant type is defined once even with no private endpoint");
	assert.ok(text.indexOf(GRANT_ACL_TYPE) < text.indexOf(" external pi_grant "), "defined before any use");
	assert.ok(text.indexOf("rme_a-vllm_") < text.indexOf("rme_ollama_"), "sorted by id");
	assert.ok(lines.includes("acl rme_ollama_host dstdomain -n host.docker.internal"));
	assert.ok(lines.includes("acl rme_ollama_port port 11434"));
	assert.ok(lines.includes("acl rme_ollama_grant external pi_grant ollama"));
	assert.ok(lines.includes("http_access deny CONNECT rme_ollama_host rme_ollama_port rme_ollama_local"), "a name that resolves to this host's loopback is still refused");
	assert.ok(lines.includes("http_access allow CONNECT rme_ollama_host rme_ollama_port rme_ollama_grant"));
	assert.ok(!lines.some((l) => l === "http_access deny rme_ollama_host rme_ollama_port"), "no trailing deny: a job's CONNECT goes on to the model include's own allow");
	assert.ok(!/pde_/.test(text), "never the model include's own ACL names");
	assert.ok(text.lastIndexOf("rme_") < text.indexOf(RESIDENT_INCLUDE_LINES[0]), "before the residents' denies");
	assert.equal(includeHasResidentRules(text), true, "the residents' lines still close the include, byte for byte");
	assert.equal(includeHasModelEndpoint(text, "ollama"), true);
	assert.equal(includeHasModelEndpoint(text, "a-vllm"), true);
	assert.equal(includeHasModelEndpoint(text, "other"), false);
	assert.equal(includeHasModelEndpoint(renderPrivateInclude([]), "ollama"), false, "an include rendered without it");
	assert.equal(includeHasModelEndpoint(null, "ollama"), false);
	// Both files together: the private endpoints first, then the model endpoints, then the tail.
	const both = renderPrivateInclude(parse(DECLARED), { modelEndpoints: [ollama] });
	assert.ok(both.indexOf("ppe_zz-last") < both.indexOf("rme_ollama") && both.indexOf("rme_ollama") < both.indexOf(RESIDENT_INCLUDE_LINES[0]));
	assert.equal(renderPrivateInclude(parse(DECLARED), { modelEndpoints: [] }), GOLDEN, "no model endpoint: byte for byte the include it was");
	for (const bad of [{ ...ollama, id: "Bad" }, { ...ollama, host: "a b" }, { ...ollama, port: 0 }]) assert.throws(() => renderPrivateInclude([], { modelEndpoints: [bad] }), /renderPrivateInclude: bad model endpoint/);
});
