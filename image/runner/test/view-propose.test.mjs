import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_VIEW_FIELDS, PROJECT_VIEW_LAYOUTS, PROJECT_VIEW_MAX_BYTES, PROJECT_VIEW_SOURCES, judgeProjectView } from "../../../worker/src/project-view.mjs";
import { VIEW_FIELDS, VIEW_FILE, VIEW_LAYOUTS, VIEW_MAX_BYTES, VIEW_PROPOSE_FACTORY, VIEW_PROPOSE_TOOL, VIEW_SOURCES, createViewPropose, viewArgsError } from "../src/view-propose.mjs";

// Issue #1328: the tool a job proposes a view of its project with. It writes one file; the worker judges it.

test("the runner's table of sources is the validator's own", () => {
	assert.deepEqual([VIEW_FIELDS, VIEW_LAYOUTS, VIEW_MAX_BYTES], [PROJECT_VIEW_FIELDS, PROJECT_VIEW_LAYOUTS, PROJECT_VIEW_MAX_BYTES]);
	assert.deepEqual(Object.entries(VIEW_SOURCES).map(([id, s]) => [id, { ...s }]), Object.entries(PROJECT_VIEW_SOURCES).map(([id, s]) => [id, { layouts: [...s.layouts], filter: Object.keys(s.filter), columns: Object.keys(s.columns), sort: [...s.sort], groupBy: [...s.groupBy] }]));
});

function bench(fs) {
	const registered = [];
	const handlers = {};
	let others = [];
	const { factories } = createViewPropose({ outbox: "/outbox", fs });
	assert.deepEqual(factories.map((f) => f.name), [VIEW_PROPOSE_FACTORY]);
	factories[0].factory({ registerTool: (tool) => registered.push(tool), on: (name, fn) => { handlers[name] = fn; }, getAllTools: () => others });
	return { tool: registered[0], call: handlers.tool_call, tools: (list) => { others = list; } };
}

test("a view is written for the worker, the last one stands, and one it could not write is an error", async () => {
	const written = [];
	const { tool } = bench({ writeFileSync: (path, text) => written.push([path, JSON.parse(text)]) });
	assert.equal(tool.name, VIEW_PROPOSE_TOOL);
	for (const id of Object.keys(PROJECT_VIEW_SOURCES)) assert.ok(tool.description.includes(`Source ${id}:`));
	const spec = { id: "lanes", layout: "table", source: "work", title: "By lane", columns: ["item", { field: "lane", label: "Where" }], sort: "-since", limit: 5 };
	const got = await tool.execute("c1", spec);
	assert.equal(got.isError, undefined);
	await tool.execute("c2", { ...spec, limit: 6 });
	assert.deepEqual(written.map(([path, s]) => [path, s.limit]), [[`/outbox/${VIEW_FILE}`, 5], [`/outbox/${VIEW_FILE}`, 6]]);
	assert.equal(judgeProjectView(JSON.stringify(written[1][1])).ok, true);
	const broken = bench({ writeFileSync: () => { throw new Error("EROFS"); } });
	assert.equal((await broken.tool.execute("c3", spec)).isError, true);
});

test("what is no view is an error result the agent can act on, and writes nothing", async () => {
	const { tool } = bench({ writeFileSync: () => assert.fail("nothing is written") });
	const ok = { id: "a", layout: "table", source: "work" };
	assert.equal(viewArgsError(ok), null);
	for (const [over, says] of [[{ query: "x" }, /unknown argument "query"/], [{ id: "A" }, /^id/], [{ source: "constructor" }, /^source/], [{ layout: "hologram" }, /^layout/], [{ source: "spend", layout: "board" }, /^layout/], [{ filter: { title: "x" } }, /no field "title"/], [{ filter: [] }, /^filter/], [{ groupBy: "title" }, /^groupBy/], [{ sort: "title" }, /^sort/], [{ columns: ["reason"] }, /^columns/], [{ columns: [null] }, /^columns/], [{ filter: { flow: ["x".repeat(9000)] } }, /at most 8192 bytes/]]) {
		assert.match(viewArgsError({ ...ok, ...over }) ?? "", says);
		assert.equal((await tool.execute("c", { ...ok, ...over })).isError, true);
	}
	assert.match(viewArgsError(null), /object/);
});

test("another extension's tool of the name is refused its call", () => {
	const { call, tools } = bench({});
	tools([{ name: VIEW_PROPOSE_TOOL, sourceInfo: { path: `<inline:${VIEW_PROPOSE_FACTORY}>` } }]);
	assert.equal(call({ toolName: VIEW_PROPOSE_TOOL }), undefined);
	tools([{ name: VIEW_PROPOSE_TOOL, sourceInfo: { path: "/workspace/.pi/x.ts" } }]);
	assert.equal(call({ toolName: VIEW_PROPOSE_TOOL }).block, true);
	assert.equal(call({ toolName: "bash" }), undefined);
});
