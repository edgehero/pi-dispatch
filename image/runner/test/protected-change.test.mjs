import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "../../../worker/test/helpers/temp-dir.mjs";
import { APPROVAL_DESCRIPTION, APPROVAL_REQUEST_DESCRIPTION, PROTECTED_CHANGE_WORDS, createRequestApproval, readPatchFile, writeApprovalFile } from "../src/request-approval.mjs";
import { APPROVAL_PATCH_ACTION, APPROVAL_PATCH_MAX_BYTES, parseApprovalFile } from "../src/request-contract.mjs";
import { PROTECTED_CHANGE_GATE, PROTECTED_PATCH_MAX_BYTES } from "../src/protected-paths.mjs";

const patchOf = (path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;
const WF = ".github/workflows/test.yml";
function tool(gates = ["deploy", PROTECTED_CHANGE_GATE], options = { request: "github" }) {
	const { state, factories } = createRequestApproval(gates, options);
	let made;
	factories[0].factory({ registerTool: (t) => { made = t; }, on() {}, getAllTools: () => [] });
	return { state, made, ask: (args) => made.execute("call-1", args) };
}

test("the contract's patch action and bound are the protected list's own", () => {
	assert.deepEqual([APPROVAL_PATCH_ACTION, APPROVAL_PATCH_MAX_BYTES], [PROTECTED_CHANGE_GATE, PROTECTED_PATCH_MAX_BYTES]);
});

test("a run whose gate is on is told to propose and never push, and every other run's tool is what it was", () => {
	const on = tool().made;
	assert.ok(on.description.startsWith(APPROVAL_REQUEST_DESCRIPTION) && on.description.endsWith(PROTECTED_CHANGE_WORDS));
	assert.match(PROTECTED_CHANGE_WORDS, /You never push a change to a protected file yourself/);
	assert.ok(on.parameters.properties.patch);
	const off = tool(["deploy"]).made;
	assert.deepEqual([off.description, off.parameters.properties.patch], [APPROVAL_REQUEST_DESCRIPTION, undefined]);
	assert.equal(tool([PROTECTED_CHANGE_GATE], {}).made.description, APPROVAL_DESCRIPTION, "no signed file, no patch");
});

test("the patch is read once, from a plain file, and handed over whole in the signed file", async () => {
	const dir = tempDir("pi-protected-runner-");
	const file = join(dir, "x.patch");
	writeFileSync(file, patchOf(WF));
	const { state, ask } = tool();
	const said = await ask({ action: PROTECTED_CHANGE_GATE, summary: "The tests need a database.", patch: file });
	assert.equal(said.isError, undefined);
	writeFileSync(file, "changed after it asked");
	const digest = writeApprovalFile({ sessionFile: join(dir, "current.jsonl"), state, approval: state.approval });
	assert.match(digest, /^[a-f0-9]{64}$/);
	assert.equal(parseApprovalFile(readFileSync(join(dir, "approval.json"), "utf8"), { forge: "github" }).patch, patchOf(WF));
});

test("nothing is asked for a patch that cannot be shown to a person", async () => {
	const dir = tempDir("pi-protected-runner-");
	const put = (name, text) => { writeFileSync(join(dir, name), text); return join(dir, name); };
	mkdirSync(join(dir, "folder"));
	symlinkSync(put("real.patch", patchOf(WF)), join(dir, "link.patch"));
	const { state, ask } = tool();
	for (const [patch, why] of [[undefined, /path of a file/], [join(dir, "none"), /ENOENT/], [join(dir, "folder"), /not a plain file/], [put("other", patchOf("src/a.js")), /not a protected file/], [put("empty", ""), /empty/], [put("bytes", Buffer.from([0xff, 0xfe, 0x0a])), /not UTF-8/], [put("big", "x".repeat(PROTECTED_PATCH_MAX_BYTES + 1)), /larger than 64 KB/]]) {
		const said = await ask({ action: PROTECTED_CHANGE_GATE, summary: "why", ...(patch === undefined ? {} : { patch }) });
		assert.equal(said.isError, true, String(why));
		assert.match(said.content[0].text, why);
		assert.equal(state.called, false);
	}
	assert.deepEqual(readPatchFile(join(dir, "link.patch")), { patch: patchOf(WF) }, "its own copy's link is its own file");
	assert.match((await ask({ action: "deploy", summary: "why", patch: join(dir, "real.patch") })).content[0].text, /goes with action protected-change only/);
	assert.match((await tool([PROTECTED_CHANGE_GATE], {}).ask({ action: PROTECTED_CHANGE_GATE, summary: "why", patch: join(dir, "real.patch") })).content[0].text, /cannot hand over a patch/);
});

test("a patch belongs to its own action: a file that says otherwise is none", () => {
	const doc = (over) => JSON.stringify({ version: 1, action: PROTECTED_CHANGE_GATE, toolCallId: "c", summary: "s", patch: "p", ...over });
	assert.equal(parseApprovalFile(doc({})).patch, "p");
	for (const over of [{ patch: undefined }, { action: "deploy" }, { patch: 1 }, { patch: "\ud800" }, { patch: "x".repeat(APPROVAL_PATCH_MAX_BYTES + 1) }]) assert.equal(parseApprovalFile(doc(over)), null, JSON.stringify(over).slice(0, 40));
	assert.equal(parseApprovalFile(doc({ action: "deploy", patch: undefined })).patch, undefined);
});
