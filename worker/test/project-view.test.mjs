import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_VIEW_DEFAULT, PROJECT_VIEW_FILTER_VALUES, PROJECT_VIEW_LAYOUTS, PROJECT_VIEW_LIMIT_MAX, PROJECT_VIEW_MAX_BYTES, PROJECT_VIEW_RESERVED_IDS, PROJECT_VIEW_SOURCES, PROJECT_VIEW_TEXT_MAX, isProjectViewId, judgeProjectView, projectViewRefusalText, projectViewTexts, projectViewWithoutText } from "../src/project-view.mjs";

// Issue #1328: the one validator of a view's spec. What a console, a job, a resident and a repository's file may say is what this takes.

const refused = (spec, options) => {
	const got = judgeProjectView(spec, options);
	assert.equal(got.ok, false, String(spec));
	return got;
};
const taken = (spec, options) => {
	const got = judgeProjectView(spec, options);
	assert.equal(got.ok, true, got.ok ? "" : projectViewRefusalText(got));
	return got.view;
};
const table = { id: "migration", layout: "table", source: "work" };

test("the issue's own example is taken, and rebuilt with nothing that was not read", () => {
	const view = taken({ id: "migration", title: " Schema migration ", layout: "table", source: "work", filter: { lane: ["work", "review", "you"], trigger: "migrate" }, columns: ["item", "lane", "checks", "review", "followUp", "spent", "since"], sort: "since", limit: 100 });
	assert.deepEqual(view, { id: "migration", title: "Schema migration", layout: "table", source: "work", filter: { lane: ["work", "review", "you"], trigger: "migrate" }, columns: ["item", "lane", "checks", "review", "followUp", "spent", "since"], sort: "since", limit: 100 });
	assert.deepEqual(taken(view), view, "what it answers is a spec it takes, unchanged");
});

test("every layout a source has is taken with its defaults, and every one it has not is refused", () => {
	for (const [source, src] of Object.entries(PROJECT_VIEW_SOURCES)) {
		for (const layout of PROJECT_VIEW_LAYOUTS) {
			const spec = { id: "a", layout, source, ...(source === "resident" ? { filter: { resident: "watcher" } } : {}), ...(layout === "custom" ? { page: { resident: "watcher", name: "deps.html" } } : {}), ...(layout === "matrix" && source !== "resident" ? { rows: src.groupBy[0], cols: src.groupBy[1] } : {}) };
			if (src.layouts.includes(layout)) assert.deepEqual(taken(taken(spec)), taken(spec), `${source} as ${layout}`);
			else assert.equal(refused(spec).field, "layout", `${source} as ${layout}`);
		}
	}
	const { id: _id, ...builtIn } = PROJECT_VIEW_DEFAULT;
	assert.deepEqual(taken({ id: "x", ...builtIn }), { id: "x", ...builtIn }, "the built-in one is a spec like any other");
	assert.deepEqual(Object.keys(PROJECT_VIEW_SOURCES), ["work", "runs", "roadmap", "spend", "outcomes", "resident"]);
});

test("a field its source does not declare is refused by its name, wherever it stands", () => {
	for (const [spec, field, name] of [
		[{ ...table, filter: { title: "x" } }, "filter", '"title"'],
		[{ ...table, filter: { model: "a" } }, "filter", '"model"'],
		[{ ...table, columns: ["item", "reason"] }, "columns", '"reason"'],
		[{ ...table, sort: "title" }, "sort", '"title"'],
		[{ ...table, groupBy: "title" }, "groupBy", '"title"'],
		[{ ...table, query: "lane=you" }, "spec", '"query"'],
		[{ ...table, window: "30d" }, "spec", '"window"'],
		[{ id: "a", layout: "matrix", source: "work", rows: "title", cols: "lane" }, "rows", '"title"'],
		[{ id: "a", layout: "matrix", source: "work", rows: "lane", cols: "spent" }, "cols", '"spent"'],
	]) {
		const got = refused(spec);
		assert.equal(got.field, field);
		assert.ok(got.rule.includes(name), got.rule);
	}
	// A field of another layout is said, never ignored.
	assert.equal(refused({ ...table, rows: "lane" }).field, "rows");
	assert.equal(refused({ id: "a", layout: "board", source: "work", columns: ["item"] }).field, "columns");
	assert.equal(refused({ id: "a", layout: "table", source: "resident", filter: { resident: "watcher" }, limit: 5 }).field, "limit");
	assert.equal(refused({ id: "a", layout: "table", source: "resident" }).field, "filter.resident");
});

test("names every object answers to are no field, no column, no source and no id", () => {
	for (const name of ["constructor", "__proto__", "prototype", "toString", "hasOwnProperty", "valueOf"]) {
		refused({ ...table, source: name });
		refused({ ...table, columns: [name] });
		refused({ ...table, columns: [{ field: name, label: "x" }] });
		refused({ ...table, sort: name });
		refused({ ...table, id: name });
		refused(`{"id":"a","layout":"table","source":"work","filter":{"${name}":"x"}}`);
		refused(`{"id":"a","layout":"table","source":"work","${name}":{"limit":3}}`);
	}
	for (const id of PROJECT_VIEW_RESERVED_IDS) assert.equal(refused({ ...table, id }).field, "id");
	// Lookalikes: a Cyrillic letter, capitals, a zero-width joiner, a trailing dash or newline.
	for (const id of ["migr\u0430tion", "Migration", "mig\u200dration", "migration-", "-a", "a\n", "", "a".repeat(33), 5, null]) assert.equal(isProjectViewId(id), false, String(id));
});

test("each limit is held, one past it and at it", () => {
	taken({ ...table, limit: 1 });
	taken({ ...table, limit: PROJECT_VIEW_LIMIT_MAX });
	for (const limit of [0, PROJECT_VIEW_LIMIT_MAX + 1, 1.5, "20", null]) assert.equal(refused({ ...table, limit }).field, "limit");
	taken({ ...table, title: "é".repeat(PROJECT_VIEW_TEXT_MAX) });
	assert.equal(refused({ ...table, title: "a".repeat(PROJECT_VIEW_TEXT_MAX + 1) }).field, "title");
	assert.equal(refused({ ...table, columns: [{ field: "item", label: "a".repeat(PROJECT_VIEW_TEXT_MAX + 1) }] }).field, "columns");
	const flows = (n) => Array.from({ length: n }, (_, i) => `f${i}`);
	taken({ ...table, filter: { flow: flows(PROJECT_VIEW_FILTER_VALUES) } });
	assert.equal(refused({ ...table, filter: { flow: flows(PROJECT_VIEW_FILTER_VALUES + 1) } }).field, "filter.flow");
	assert.equal(refused({ ...table, filter: { flow: [] } }).field, "filter.flow");
	assert.equal(refused({ ...table, filter: { flow: ["a", "a"] } }).field, "filter.flow");
	// By bytes and not by characters, and of the text as it came.
	const pad = (bytes) => JSON.stringify(table).slice(0, -1) + " ".repeat(bytes - JSON.stringify(table).length) + "}";
	assert.equal(Buffer.byteLength(pad(PROJECT_VIEW_MAX_BYTES)), PROJECT_VIEW_MAX_BYTES);
	taken(pad(PROJECT_VIEW_MAX_BYTES));
	assert.equal(refused(pad(PROJECT_VIEW_MAX_BYTES + 1)).reason, "view-oversize");
});

test("a title and a label are one line a person can read whole", () => {
	for (const title of ["", "  ", "two\nlines", "a\u202eb", "a\u200bb", "a\ufffeb", `a${" ".repeat(12)}b`, 5, null, ["x"]]) assert.equal(refused({ ...table, title }).field, "title", JSON.stringify(title));
	assert.equal(refused({ ...table, columns: [{ field: "item", label: "a\u2066b" }] }).field, "columns");
	assert.equal(refused({ ...table, columns: [{ field: "item", label: "a\ufffeb" }] }).field, "columns");
	assert.deepEqual(taken({ ...table, columns: [{ field: "item", label: " The <b>task</b> " }, { field: "lane" }] }).columns, [{ field: "item", label: "The <b>task</b>" }, "lane"], "markup is text, kept as it was written");
});

test("a refusal repeats a name as plain letters alone, and never a value", () => {
	const got = refused({ ...table, "<img src=x onerror=alert(1)>": 1 });
	assert.doesNotMatch(got.rule, /[<>()=]/);
	assert.doesNotMatch(refused({ ...table, title: "s3cret-token\n" + "x" }).rule, /s3cret/);
	assert.doesNotMatch(refused({ ...table, filter: { flow: "S3CRET VALUE" } }).rule, /S3CRET/);
	assert.ok(refused({ ...table, ["k".repeat(500)]: 1 }).rule.length < 400);
});

test("what is no JSON object, or says a field twice, is refused", () => {
	for (const spec of ["", "[]", "null", "5", '"x"', "{", undefined, [table], () => 1]) refused(spec);
	assert.match(refused('{"id":"a","layout":"table","source":"work","source":"runs"}').rule, /twice/);
	const loop = {};
	loop.loop = loop;
	refused(loop);
	refused({ ...table, toJSON: () => { throw new Error("no"); } });
});

test("a caller that knows the id takes no other", () => {
	assert.equal(taken({ layout: "table", source: "work" }, { id: "from-file" }).id, "from-file");
	assert.equal(refused({ ...table }, { id: "other" }).field, "id");
	assert.equal(refused({ layout: "table", source: "work" }).field, "id");
});

test("a view without its author's words keeps everything else", () => {
	const view = taken({ ...table, title: "Secret plan", columns: [{ field: "item", label: "Codename" }, "lane"] });
	assert.deepEqual(projectViewTexts(view), ["Secret plan", "Codename"]);
	const bare = projectViewWithoutText(view);
	assert.deepEqual(projectViewTexts(bare), []);
	assert.deepEqual(bare.columns, ["item", "lane"]);
	assert.doesNotMatch(JSON.stringify(bare), /Secret|Codename/);
});

// Issue #1329: the page a custom view draws, in one of three closed forms.
test("a custom view names one page, by a form its author may use, and nothing of how it draws", () => {
	const custom = { id: "deps", layout: "custom", source: "work" };
	const sha256 = "a".repeat(64);
	for (const page of [{ resident: "upgrader", name: "deps.html" }, { run: "job-7", name: "deps.html" }, { run: "job-7", name: "deps.html", host: "build-1" }, { run: "job-7", name: "deps.html", host: "build-1", sha256 }]) {
		const view = taken({ ...custom, page });
		assert.deepEqual([view.page, view.sort, view.limit, view.groupBy], [page, "since", 50, undefined]);
		assert.deepEqual(taken(view), view);
	}
	assert.deepEqual(taken({ ...custom, page: { file: "deps.html" } }, { repository: true }).page, { file: "deps.html" });
	for (const [page, field] of [
		[undefined, "page"], ["deps.html", "page"], [{}, "page"], [{ name: "deps.html" }, "page"], [{ url: "https://x.example" }, "page"], [{ resident: "upgrader", name: "deps.html", height: 900 }, "page"], [{ resident: "upgrader", run: "job-7", name: "deps.html" }, "page"],
		[{ file: "deps.html" }, "page"], [{ resident: "Up", name: "deps.html" }, "page.resident"], [{ resident: "upgrader", name: "../deps.html" }, "page.name"], [{ run: "job 7", name: "deps.html" }, "page.run"], [{ run: "job-7", name: "deps.html", host: "a b" }, "page.host"], [{ run: "job-7", name: "deps.html", sha256: "x" }, "page.sha256"],
	]) assert.equal(refused({ ...custom, page }).field, field, JSON.stringify(page));
	// A merged file counts as adopted, so it may name no run's page, and no file but the one beside it.
	for (const page of [{ run: "job-7", name: "deps.html" }, { file: "other.html" }, { file: "../deps.html" }]) assert.equal(refused({ ...custom, page }, { repository: true }).field, "page");
	assert.equal(refused({ ...table, page: { resident: "upgrader", name: "deps.html" } }).field, "page", "no other layout has one");
	assert.equal(refused({ ...custom, page: { resident: "upgrader", name: "deps.html" }, columns: ["item"] }).field, "columns");
	// A page of spend is given amounts by one field, which its spec names; rows of anything else are no groups.
	const page = { resident: "upgrader", name: "deps.html" };
	assert.equal(taken({ ...custom, source: "spend", page }).groupBy, "flow");
	assert.equal(taken({ ...custom, source: "spend", page, groupBy: "day" }).groupBy, "day");
	assert.equal(refused({ ...custom, page, groupBy: "lane" }).field, "groupBy");
});
