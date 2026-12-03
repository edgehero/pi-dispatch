// Issue #1192: a resident's pin tools keep /pages/pins.json and say the worker's last answer from /inbox/pins.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PAGE_NAME_RE, PIN_PAGE_TOOL, RESIDENT_PINS_FILE, RESIDENT_PINS_MAX, UNPIN_PAGE_TOOL, createResidentPins } from "../src/resident-pins.mjs";
import { ARTIFACT_NAME_RE } from "../../../worker/src/artifacts-record.mjs";
import { ARTIFACT_PINS_MAX } from "../../../worker/src/artifact-pins.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

function world() {
	const root = tempDir("resident-pins-");
	const pagesDir = join(root, "pages");
	const inboxDir = join(root, "inbox");
	mkdirSync(pagesDir);
	mkdirSync(inboxDir);
	const pins = createResidentPins({ pagesDir, inboxDir });
	const call = (name, args) => pins.tools.find((t) => t.name === name).execute("call-1", args);
	const listed = () => JSON.parse(readFileSync(join(pagesDir, RESIDENT_PINS_FILE), "utf8"));
	return { pagesDir, inboxDir, pins, call, listed };
}
const said = (out) => out.content[0].text;

test("the rule and the limit are the worker's own, and the tools exist only where a resident has a pages folder", () => {
	assert.equal(PAGE_NAME_RE.source, ARTIFACT_NAME_RE.source);
	assert.equal(RESIDENT_PINS_MAX, ARTIFACT_PINS_MAX);
	assert.equal(createResidentPins({ pagesDir: join(tempDir("resident-pins-none-"), "pages") }), null);
	const { pins } = world();
	assert.deepEqual(pins.names, [PIN_PAGE_TOOL, UNPIN_PAGE_TOOL]);
	const registered = [];
	pins.factories[0].factory({ registerTool: (tool) => registered.push(tool.name) });
	assert.deepEqual(registered, ["pin_page", "unpin_page"]);
});

test("pin_page lists the page in pins.json, written whole by a rename, once; unpin_page takes it off; the worker's last answer is said (#1192)", async () => {
	const { pagesDir, inboxDir, call, listed } = world();
	const first = await call(PIN_PAGE_TOOL, { name: "decisions.html" });
	assert.equal(said(first), "Asked your worker to pin decisions.html; it reads /pages within a minute. Its last answer for decisions.html: none yet.");
	assert.deepEqual(listed(), { version: 1, pins: ["decisions.html"] });
	await call(PIN_PAGE_TOOL, { name: "decisions.html" });
	assert.deepEqual(listed().pins, ["decisions.html"], "once");
	assert.deepEqual(readdirSync(pagesDir), [RESIDENT_PINS_FILE], "no temporary left");
	writeFileSync(join(inboxDir, RESIDENT_PINS_FILE), JSON.stringify({ version: 1, at: "2026-12-03T12:00:00.000Z", limit: 8, pins: [{ name: "decisions.html", state: "held", until: "2026-12-10T12:00:00.000Z" }] }));
	assert.match(said(await call(PIN_PAGE_TOOL, { name: "decisions.html" })), /not pinned: a person unpinned it, so it may not be pinned again until 2026-12-10T12:00:00\.000Z\.$/);
	writeFileSync(join(inboxDir, RESIDENT_PINS_FILE), JSON.stringify({ version: 1, at: "x", limit: 8, pins: [{ name: "decisions.html", state: "pinned" }] }));
	assert.match(said(await call(PIN_PAGE_TOOL, { name: "decisions.html" })), /Its last answer for decisions\.html: pinned\.$/);
	await call(UNPIN_PAGE_TOOL, { name: "decisions.html" });
	assert.deepEqual(listed(), { version: 1, pins: [] });
});

test("a name that is no page's, page.json or pins.json is refused; a ninth is refused; nothing is written for either (#1192)", async () => {
	const { call, listed } = world();
	for (const name of ["../x", "", "page.json", "pins.json", ".hidden"]) {
		const out = await call(PIN_PAGE_TOOL, { name });
		assert.equal(out.isError, true, name);
	}
	for (let i = 0; i < 8; i++) await call(PIN_PAGE_TOOL, { name: `p${i}.html` });
	const ninth = await call(PIN_PAGE_TOOL, { name: "p8.html" });
	assert.equal(ninth.isError, true);
	assert.match(said(ninth), /You already ask for 8 pins/);
	assert.equal(listed().pins.length, 8);
});
