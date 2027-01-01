import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { overlayMcpChecks } from "../src/doctor.mjs";
import { allowlistEntryFor, egressRefusalFor, parseAllowlist } from "../src/egress-allowlist.mjs";
import { configuredMcpAuth } from "../src/mcp-auth-config.mjs";
import { parseOverlayMcp } from "../src/mcp-config.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const OVERLAY = "/srv/pi-global";
const doc = (mcpServers) => parseOverlayMcp(JSON.stringify({ mcpServers }));
const armed = { PI_EGRESS: "1" };
const run = ({ parsed = null, env = armed, files = [], allowlist = [], endpoints = [], read, ...rest } = {}) =>
	overlayMcpChecks({ overlay: OVERLAY, env, fileExists: (p) => files.includes(p), read: read ?? (() => parsed), allowlist, endpoints: () => endpoints, ...rest });

test("parseAllowlist and allowlistEntryFor read the file as squid's dstdomain does", () => {
	const entries = parseAllowlist("# models\napi.example.com\n .Docs.Example.org # inline\n\n  github.com\n");
	assert.deepEqual(entries, ["api.example.com", ".docs.example.org", "github.com"]);
	// One entry per line: squid reads `a b` as one entry that matches neither (measured), so neither is admitted.
	assert.deepEqual(parseAllowlist("two.example.net three.example.net\nfour.example.net\tfive.example.net\n"), []);
	// A `#` inside a word is part of it, and the word matches nothing.
	assert.deepEqual(parseAllowlist("a.com#x\n"), ["a.com#x"]);
	assert.equal(allowlistEntryFor(entries, "api.example.com"), "api.example.com");
	assert.equal(allowlistEntryFor(entries, "sub.api.example.com"), null, "a name without a dot admits only itself");
	assert.equal(allowlistEntryFor(entries, "docs.example.org"), ".docs.example.org");
	assert.equal(allowlistEntryFor(entries, "A.DOCS.example.org"), ".docs.example.org");
	assert.equal(allowlistEntryFor(entries, "notdocs.example.org"), null);
	assert.equal(allowlistEntryFor(entries, "example.org"), null);
});

test("egressRefusalFor: an allowlisted name on 443, or a declared endpoint's exact host and port", () => {
	const allowlist = parseAllowlist("mcp.example.com\n.corp.example\n");
	const endpoints = [{ id: "lan", host: "192.168.1.5", port: 8080 }];
	assert.equal(egressRefusalFor("https://mcp.example.com/mcp", { allowlist }), null);
	assert.equal(egressRefusalFor("https://mcp.example.com:443/mcp", { allowlist }), null);
	assert.match(egressRefusalFor("http://mcp.example.com:443/mcp", { allowlist }), /for TLS/, "plain http to the TLS port the proxy opens never connects");
	assert.equal(egressRefusalFor("https://mcp.example.com./mcp", { allowlist }), null, "one trailing dot, as baseUrlTarget strips it");
	assert.equal(egressRefusalFor("https://tools.corp.example/mcp", { allowlist }), null);
	assert.equal(egressRefusalFor("http://192.168.1.5:8080/mcp", { allowlist, endpoints }), null);
	assert.match(egressRefusalFor("https://mcp.example.com:8443/mcp", { allowlist }), /port 443 only, and this is port 8443/);
	assert.match(egressRefusalFor("http://mcp.example.com/mcp", { allowlist }), /port 443 only, and this is port 80/);
	assert.match(egressRefusalFor("https://other.example.com/mcp", { allowlist }), /not in egress-allowlist\.conf$/);
	assert.match(egressRefusalFor("http://192.168.1.5:9090/mcp", { allowlist, endpoints }), /not in egress-allowlist\.conf, and port 9090 opens only as a declared endpoint/);
	assert.match(egressRefusalFor("ftp://h/x"), /not an http or https URL/);
	// The proxy never opens its own machine from the allowlist (`to_host_local`), whatever the file says.
	const local = parseAllowlist("127.0.0.1\nlocalhost\n169.254.169.254\n[::1]\n[fe80::1]\n10.0.2.2\n");
	for (const url of ["https://127.0.0.1/mcp", "https://localhost/mcp", "https://169.254.169.254/mcp", "https://[::1]/mcp", "https://[fe80::1]/mcp", "https://10.0.2.2/mcp"]) {
		assert.match(egressRefusalFor(url, { allowlist: local }), /proxy's own machine/, url);
	}
	// A declared endpoint is its own route.
	assert.equal(egressRefusalFor("http://host.docker.internal:8080/mcp", { endpoints: [{ host: "host.docker.internal", port: 8080 }] }), null);
});

test("overlayMcpChecks: no file says nothing; a file names what it offers", () => {
	assert.deepEqual(run(), []);
	const checks = run({ parsed: doc({ docs: { url: "https://mcp.example.com/mcp", description: "Docs" } }), allowlist: ["mcp.example.com"] });
	assert.deepEqual(checks.map((c) => [c.ok, c.label]), [[true, "Overlay mcp.json offers 1 MCP server to triggers that name them (docs)"]]);
	assert.equal(run({ parsed: doc({}) })[0].label, "Overlay mcp.json offers no MCP server");
});

test("overlayMcpChecks: a refused server, an unreadable file and an mcp-auth.json are each ✗", () => {
	const refused = run({ parsed: doc({ bad: { url: "https://h/m", oauth: {}, description: "x" } }) });
	assert.equal(refused[1].ok, false);
	assert.match(refused[1].label, /server "bad" is refused: `oauth` is not accepted/);
	const unreadable = run({ read: () => { throw Object.assign(new Error("/srv/pi-global/mcp.json: is a link"), { mcpConfig: true }); } });
	assert.equal(unreadable[0].ok, false);
	assert.match(unreadable[0].label, /is a link/);
	const eacces = run({ read: () => { throw Object.assign(new Error("x"), { code: "EACCES" }); } });
	assert.match(eacces[0].label, /cannot be read \(EACCES\)/);
	const auth = run({ files: [`${OVERLAY}/mcp-auth.json`] });
	assert.equal(auth[0].ok, false);
	assert.match(auth[0].label, /mcp-auth\.json/);
	assert.equal(auth[0].fixAction.describe, `rm ${OVERLAY}/mcp-auth.json`);
});

test("overlayMcpChecks: with the policy on, an unreachable HTTP server and a package runner are ⚠; off, only the runner", () => {
	const parsed = doc({
		far: { url: "https://far.example.com/mcp", description: "Far" },
		near: { url: "https://mcp.example.com/mcp", description: "Near" },
		off: { url: "https://far.example.com/mcp", description: "Off", enabled: false },
		npx: { command: "npx", args: ["-y", "pkg@1"], allowPackageRunner: true, description: "Npx" },
	});
	const on = run({ parsed, allowlist: ["mcp.example.com"] });
	const warned = on.filter((c) => c.warn);
	assert.equal(warned.length, 2);
	assert.match(warned.find((c) => c.label.includes("far"))?.label, /MCP server far \(far\.example\.com\) is not reachable with the egress policy on: far\.example\.com is not in egress-allowlist\.conf/);
	// Issue #1876: a job of a project that reaches any site reaches it all the same; an address of the own network it does not.
	const open = run({ parsed, allowlist: ["mcp.example.com"], anySite: ["web"] }).find((c) => c.label.includes("server far"));
	assert.match(open.label, /is not reachable with the egress policy on, but for a job of web, which may reach any site: far/);
	assert.match(open.fix, /Until then no other job can reach it$/);
	assert.match(run({ parsed: doc({ lan: { url: "https://10.0.0.7/mcp", description: "Lan" } }), allowlist: [], anySite: ["web"] }).find((c) => c.label.includes("server lan")).label, /with the egress policy on: /);
	assert.match(warned.find((c) => c.label.includes("npx"))?.label, /runs npx, which fetches the server from a package registry/);
	assert.match(warned.find((c) => c.label.includes("npx"))?.fix, /allowlist registry\.npmjs\.org/);
	// Already allowlisted: not suggested again.
	assert.doesNotMatch(run({ parsed, allowlist: ["mcp.example.com", "registry.npmjs.org"] }).find((c) => c.warn && c.label.includes("runs npx")).fix, /allowlist/);
	// uvx needs both of PyPI's hosts; with one listed, the other is named.
	const uvx = doc({ uv: { command: "uvx", args: ["pkg==1"], allowPackageRunner: true, description: "Uv" } });
	assert.match(run({ parsed: uvx, allowlist: ["pypi.org"] }).find((c) => c.warn).fix, /allowlist files\.pythonhosted\.org in/);
	assert.match(run({ parsed: uvx, allowlist: [] }).find((c) => c.warn).fix, /allowlist pypi\.org and files\.pythonhosted\.org in/);
	const offPolicy = run({ parsed, env: { PI_EGRESS: "0" }, allowlist: [] });
	assert.deepEqual(offPolicy.filter((c) => c.warn).map((c) => c.label.split(" ")[2]), ["npx"]);
	assert.doesNotMatch(offPolicy.find((c) => c.warn).fix, /allowlist/);
	// The endpoints are read only when an HTTP server needs them.
	let reads = 0;
	overlayMcpChecks({ overlay: OVERLAY, env: armed, fileExists: () => false, read: () => doc({ s: { command: "/bin/s", description: "S" } }), endpoints: () => (reads += 1, []) });
	assert.equal(reads, 0);
});

// Issue #1264: the servers a host signs in to.
const signed = (over = {}) => ({ type: "http", url: "https://mcp.notes.example/mcp", description: "Notes", signIn: { host: "mini1" }, ...over });
const signInLines = (rows, { off = false, liveHosts = [] } = {}) =>
	run({ env: { PI_EGRESS: "0" }, parsed: doc({ notes: signed(off ? { enabled: false } : {}) }), signIns: typeof rows === "function" ? rows : () => rows, liveHosts }).filter((c) => !c.label.startsWith("Overlay mcp.json offers"));
const row = (state, over = {}) => ({ server: "notes", ownerHost: "mini1", state, renewable: true, expiresAt: 5, ...over });

test("a server that needs a person is ⚠ with the command that mends it, and never ✗: `up` would stop before the console a person signs in from (#1264)", () => {
	for (const [state, said] of [["disconnected", /nobody is signed in to it on this host, so a job that names it is refused before it spends/], ["reauth-required", /the vendor ended this host's sign-in/], ["changed", /its entry changed since a person signed in/], ["refresh-uncertain", /did not confirm the last renewal/], ["something-newer", /nobody is signed in/]]) {
		const [line, ...more] = signInLines([row(state)]);
		assert.deepEqual([more, line.ok, line.warn], [[], false, true], state);
		assert.match(line.label, said);
		assert.match(line.fix, /`pi-dispatch mcp login notes`/, state);
	}
	assert.deepEqual(signInLines([row("connected")]), [{ ok: true, label: "MCP server notes: this host is signed in and renews its access" }]);
	assert.match(signInLines([row("connected", { renewable: false })])[0].label, /cannot be renewed: sign in again when it ends$/);
	assert.match(signInLines([row("connected", { renewable: false, expiresAt: null })])[0].label, /this host is signed in$/);
	assert.deepEqual(signInLines([row("disconnected")], { off: true }), [], "a server no job may use needs nobody");
	assert.match(signInLines([row("left-over")], { off: true })[0].fix, /`pi-dispatch mcp logout notes`/, "what is still kept is said whatever the entry is");
	assert.match(signInLines([row("unavailable")])[0].fix, /permissions of the `mcp-auth` folder/);
});

test("a sign-in another host keeps passes, unless hosts are published and none has that name (#1264)", () => {
	const other = [row("other-host", { ownerHost: "mini2" })];
	assert.equal(signInLines(other)[0].ok, true);
	assert.equal(signInLines(other, { liveHosts: ["mini1", "mini2"] })[0].ok, true);
	const [line] = signInLines(other, { liveHosts: ["mini1"] });
	assert.deepEqual([line.ok, line.warn], [false, true]);
	assert.match(line.label, /kept on mini2, and no running worker has that name, so its jobs wait/);
});

test("the sign-ins are read from this host's own files with nothing sent and nothing made; one that cannot be read is said by its closed word (#1264)", () => {
	const settingsFile = join(tempDir("doctor-mcp-"), "settings.json");
	const overlay = tempDir("doctor-mcp-overlay-");
	writeFileSync(join(overlay, "mcp.json"), JSON.stringify({ mcpServers: { notes: signed() } }));
	const rows = configuredMcpAuth({ config: { globalPiDir: overlay, settingsFile, workerName: "mini1" }, fetch: () => assert.fail("nothing is sent") }).status();
	assert.match(signInLines(rows)[0].label, /nobody is signed in/);
	assert.equal(existsSync(join(dirname(settingsFile), "mcp-auth")), false);
	const broken = signInLines(() => { throw Object.assign(new Error("EACCES /home/ops/secret"), { code: "EACCES" }); });
	assert.equal(broken.length, 1);
	assert.ok(!JSON.stringify(broken).includes("/home/ops"));
	assert.equal(broken[0].warn, true);
});
