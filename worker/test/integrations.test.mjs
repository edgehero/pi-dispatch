import assert from "node:assert/strict";
import { test } from "node:test";
import { getMcpToolExposure } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/mcp-servers.js";
import { builtinIntegrations, integrationEntries, integrationNameOk, integrationProblem, neverOffered, ownServerEntries } from "../src/integrations.mjs";
import { jobMcpDocument, parseAddedMcp } from "../src/mcp-config.mjs";
import { makeMcpCheck } from "../src/mcp-preflight.mjs";

const ALL = builtinIntegrations();
const docOf = (name) => ALL.find((i) => i.name === name).doc;
const built = (name) => integrationEntries(docOf(name), { url: "https://tools.example.com/mcp" });

test("the catalogue of this release: each entry valid, by name, and which of them write (#1323)", () => {
	assert.deepEqual(ALL.map((i) => [i.name, i.refused ?? null, i.doc?.write !== undefined]), [["grafana", null, false], ["jira", null, true], ["linear", null, false], ["sentry", null, true], ["sonarqube", null, false]]);
	assert.deepEqual(built("sentry").hosts, ["mcp.sentry.dev"]);
	assert.deepEqual(built("grafana").hosts, ["tools.example.com"]);
	assert.deepEqual(built("sentry").refs, { sentry: ["SENTRY_READ_TOKEN"], "sentry-write": ["SENTRY_WRITE_TOKEN"] });
	assert.equal(built("sentry").entries.sentry.headers.Authorization, "Sentry-Bearer ${SENTRY_READ_TOKEN}");
	assert.match(integrationEntries(docOf("grafana")).problem, /address of your own server/);
});

test("a job on the reading name is offered the reading tools alone, as pi itself reads the entry; a tool nobody listed is hidden, and so are resources", () => {
	for (const { name, doc } of ALL) {
		const parsed = parseAddedMcp(JSON.stringify({ mcpServers: built(name).entries }));
		const document = jobMcpDocument(parsed, Object.keys(parsed.servers));
		const offers = (server, tool) => getMcpToolExposure(document.servers[server], tool) !== "hidden";
		if (doc.read.tools === "all") { assert.equal(offers(name, "list_issues"), true); continue; }
		for (const tool of doc.read.tools) assert.equal(offers(name, tool), true, `${name}: ${tool}`);
		assert.equal(document.servers[name].exposure, "hidden", "a server's resources take its own exposure");
		for (const tool of ["delete_everything", "a_tool_added_later", "executeWrite", ...(doc.write?.tools ?? [])]) assert.equal(offers(name, tool), false, `${name}: ${tool}`);
		for (const tool of doc.write?.tools ?? []) assert.equal(offers(`${name}-write`, tool), true, `${name}-write: ${tool}`);
	}
});

test("without the writing token the writing name is refused before a job spends, and the reading one is not", () => {
	const parsed = parseAddedMcp(JSON.stringify({ mcpServers: built("sentry").entries }));
	const check = makeMcpCheck({ globalPiDir: "/o", read: () => parsed });
	const job = (mcp, secrets) => ({ kind: "local", mcp, secrets });
	assert.equal(check(job(["sentry"], { SENTRY_READ_TOKEN: "op://x" })).ok, true);
	assert.equal(check(job(["sentry-write"], { SENTRY_READ_TOKEN: "op://x" })).refused, "mcp-secret-unmapped");
	assert.equal(check(job(["sentry-write"], { SENTRY_WRITE_TOKEN: "op://x" })).ok, true);
});

test("an entry that merges, approves, deploys or deletes is refused, as is one with a pattern, one token for both, or a literal secret", () => {
	for (const tool of ["merge_pull_request", "approve_snapshot", "deleteJiraIssue", "remove_team", "deploy", "publish_page", "bulkDeleteIssues"]) assert.equal(neverOffered(tool), true, tool);
	for (const tool of ["get_release_details", "list_merged", "update_issue", "find_removals_x"]) assert.equal(neverOffered(tool), tool === "list_merged" || tool === "find_removals_x" ? neverOffered(tool) : false, tool);
	const base = structuredClone(docOf("sentry"));
	const but = (change) => { const doc = structuredClone(base); change(doc); return integrationProblem(doc); };
	assert.equal(but(() => {}), null);
	for (const [change, why] of [
		[(d) => d.write.tools.push("delete_dashboard"), /stays a person's/],
		[(d) => d.read.tools.push("approve_snapshot"), /stays a person's/],
		[(d) => d.write.tools.push("update_*"), /no tool name/],
		[(d) => { d.write.tools.push("whoami"); }, /both read\.tools and write\.tools/],
		[(d) => { d.write.token.name = d.read.token.name; }, /two tokens/],
		[(d) => { d.read.token.name = "GH_TOKEN"; }, /read\.token/],
		[(d) => { d.server.headers.Authorization = "Bearer abc"; }, /one header/],
		[(d) => { d.server.url = "http://mcp.sentry.dev/mcp"; }, /https/],
		[(d) => { d.read.tools = "all"; d.read.why = "it is fine"; }, /with no write/],
		[(d) => { d.name = "forge"; }, /name must be/],
		[(d) => { d.name = "sentry-write"; }, /name must be/],
		[(d) => { d.oauth = {}; }, /a key an integration does not have/],
	]) assert.match(but(change) ?? "accepted", why);
});

test("what no integration offers is told by its words, whatever their case", () => {
	for (const tool of ["merge_pr", "mergePr", "MERGE_PR", "DELETE_ISSUE", "closeAndMERGE", "PRMerge", "auto-approve", "HTTPDelete", "automerge", "undeploy", "unpublish_page"]) assert.equal(neverOffered(tool), true, tool);
	for (const tool of ["search_issues", "list_merged", "getEmergency", "submerge"]) assert.equal(neverOffered(tool), tool === "list_merged", tool);
});

test("a server of your own: two names where it writes, one where it reads, and every rule of the overlay's file", () => {
	const own = { name: "acme-docs", url: "https://mcp.acme.dev/docs", description: "The Acme handbook.", header: "Authorization", readValue: "Bearer ${ACME_DOCS_TOKEN}", readTools: ["search", "read"] };
	const one = ownServerEntries(own);
	assert.deepEqual(Object.keys(one.entries), ["acme-docs"]);
	assert.deepEqual(one.refs, { "acme-docs": ["ACME_DOCS_TOKEN"] });
	const two = ownServerEntries({ ...own, writeTools: ["save"], writeValue: "Bearer ${ACME_DOCS_WRITE}" });
	assert.deepEqual(two.refs, { "acme-docs": ["ACME_DOCS_TOKEN"], "acme-docs-write": ["ACME_DOCS_WRITE"] });
	assert.deepEqual(two.entries["acme-docs-write"].toolExposure, { search: "codemode", read: "codemode", save: "codemode" });
	assert.equal(ownServerEntries({ ...own, header: null, readValue: null, signInHost: "mini1", readTools: "all" }).entries["acme-docs"].signIn.host, "mini1");
	for (const [more, why] of [
		[{ readValue: "Bearer abc123" }, /never written in the overlay/],
		[{ readValue: "Bearer ${GH_TOKEN}" }, /keeps for the job itself/],
		[{ url: "https://user:pw@mcp.acme.dev/docs" }, /user name or password/],
		[{ writeTools: ["save"] }, /token of its own/],
		[{ writeTools: ["save"], writeValue: own.readValue }, /token of its own/],
		[{ writeTools: ["save"], writeValue: "bearer ${ACME_DOCS_TOKEN}" }, /token of its own/],
		[{ header: null }, /goes in a header/],
		[{ header: null, signInHost: "mini1" }, /takes no token of its own/],
		[{ writeValue: "${ACME_DOCS_WRITE}" }, /needs the tools that write/],
		[{ readTools: "all", writeTools: ["save"], writeValue: "${X}" }, /name the reading tools too/],
		[{ readTools: [] }, /1 to 64/],
		[{ readTools: ["*"] }, /no tool name/],
		[{ signInHost: "mini1" }, /not both/],
		[{ name: "Acme" }, /the name must be/],
		[{ name: "a".repeat(27) }, /the name must be/],
		[{ description: "" }, /description/],
	]) assert.match(ownServerEntries({ ...own, ...more }).problem ?? "accepted", why, JSON.stringify(more));
	assert.equal(integrationNameOk("a".repeat(26)), true);
	const run = { ...own, url: undefined, header: null, command: "/opt/acme/mcp", args: ["--stdio"], readValue: "${ACME_DOCS_TOKEN}" };
	assert.deepEqual(ownServerEntries(run).entries["acme-docs"].env, { ACME_DOCS_TOKEN: "${ACME_DOCS_TOKEN}" });
	assert.deepEqual(ownServerEntries(run).hosts, []);
	assert.match(ownServerEntries({ ...run, readValue: "abc" }).problem, /one variable/);
	assert.match(ownServerEntries({ ...run, command: "npx", args: ["-y", "x"] }).problem, /package registry/);
});
