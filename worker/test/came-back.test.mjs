import assert from "node:assert/strict";
import { test } from "node:test";
import { CAME_BACK_DONE, CAME_BACK_MAX, cameBackKey, cameBackText, makeCameBack, timesText, triedListOf, triedOf, triedWith, withCameBack } from "../src/came-back.mjs";
import { publishRedactor } from "../src/doctor-results.mjs";
import { taskWordsOf } from "../src/new-task.mjs";
import { CAME_BACK_KEPT_MS, WORK_KEPT_MS } from "../src/retention.mjs";
import { draftMarks } from "../src/task-draft.mjs";

// Issue #1698 (REQ-SAME-TASK, DES-SAME-TASK): what a task that came back was before, in its text, on its key and in no other word.

const FIRST = { ref: "github:acme/web#441", title: "Two downloads", at: Date.parse("2026-10-03T09:00:00Z"), pr: 447, change: "The button waits 1 second" };
const SECOND = { ref: "github:acme/web#498", title: "Export makes two files", at: Date.parse("2026-11-16T09:00:00Z"), pr: 503, change: "The button is off while it asks" };

test("one of what was tried is read back only whole: a task of a forge or of a folder, its time, and its pull request with what that changed", () => {
	assert.deepEqual(triedOf({ ...FIRST, more: "x" }), FIRST);
	assert.deepEqual(triedOf({ ref: "local:web#12", title: "Tidy", at: null, change: "x" }), { ref: "local:web#12", title: "Tidy", at: null }, "what a pull request changed goes with one alone");
	for (const bad of [null, "x", {}, { ...FIRST, ref: "acme/web#441" }, { ...FIRST, ref: "github:acme/web!447" }, { ...FIRST, title: " " }, { ...FIRST, at: "2026" }, { ...FIRST, at: -1 }, { ...FIRST, pr: 0 }, { ...FIRST, pr: "447" }, { ref: "local:web#12", title: "T", at: 1, pr: 4 }]) assert.equal(triedOf(bad), null, JSON.stringify(bad));
	assert.equal(triedOf({ ...FIRST, title: "Two\u202e\ndownloads" }).title, "Two downloads");
	assert.deepEqual([8.64e15, 8.64e15 + 1].map((at) => triedOf({ ...FIRST, at })?.at ?? null), [8.64e15, null], "a day that no calendar has is none");
});

test("the list: 1 to 10, each once, and past that the first stays with the newest", () => {
	assert.deepEqual(triedListOf([FIRST, SECOND]), [FIRST, SECOND]);
	const many = Array.from({ length: CAME_BACK_MAX }, (_, i) => ({ ...FIRST, ref: `github:acme/web#${i + 1}` }));
	for (const bad of [[], "x", null, [FIRST, FIRST], [FIRST, { ...FIRST, ref: "github:Acme/Web#441" }], [FIRST, {}], [...many, SECOND]]) assert.equal(triedListOf(bad), null);
	const next = triedWith(many, SECOND);
	assert.deepEqual([next.length, next[0].ref, next[1].ref, next.at(-1).ref], [CAME_BACK_MAX, "github:acme/web#1", "github:acme/web#3", SECOND.ref]);
	assert.deepEqual(triedWith([FIRST, SECOND], { ...FIRST, title: "Again" }).map((t) => t.title), [SECOND.title, "Again"], "one that is named again stands once");
	assert.deepEqual([[FIRST], [FIRST, SECOND], many.slice(0, 3)].map(timesText), ["once", "twice", "3 times"]);
	assert.equal(timesText(Array.from({ length: CAME_BACK_MAX }, () => FIRST)), `at least ${CAME_BACK_MAX} times`, "past the most that is kept nobody knows");
});

test("the text names each task and its pull request as links with their dates, no title of them, and asks for the cause from the second time on", () => {
	const once = cameBackText([FIRST], "github:acme/web");
	assert.equal(once, "## It came back\n\nThis was solved before, and it is back. Read what was changed then before you change anything.\n\n- #441, closed on 3 Oct 2026 with pull request #447");
	const twice = cameBackText([FIRST, SECOND], "github:Acme/Web");
	assert.match(twice, /solved twice before, and it is back\. Look for the cause first/);
	assert.match(twice, /\n- #441, closed on 3 Oct 2026 with pull request #447\n- #498, closed on 16 Nov 2026 with pull request #503$/);
	for (const text of [once, twice]) {
		for (const { title, change } of [FIRST, SECOND]) assert.ok(!text.includes(title) && !text.includes(change), "a stranger's words reach no model");
		assert.deepEqual(draftMarks({ title: "T", body: text }).closing, [], "and a pull request that repeats a line of it closes nothing");
	}
	const names = (tried, member) => cameBackText([tried], member).split("\n").at(-1);
	assert.equal(names(FIRST, "github:acme/api"), "- acme/web#441, closed on 3 Oct 2026 with pull request acme/web#447");
	assert.equal(names({ ...FIRST, ref: "gitlab:grp/ui#7", pr: 9 }, "gitlab:grp/ui"), "- #7, closed on 3 Oct 2026 with pull request !9");
	assert.equal(names({ ...FIRST, ref: "gitlab:grp/ui#7", pr: 9 }, "github:acme/web"), "- grp/ui#7 on GitLab, closed on 3 Oct 2026 with pull request grp/ui!9 on GitLab");
	assert.equal(names(FIRST, null), "- acme/web#441 on GitHub, closed on 3 Oct 2026 with pull request acme/web#447 on GitHub", "a folder has no repository of its own");
	assert.equal(names({ ref: "local:web#12", title: "T", at: FIRST.at }, null), "- web-12, a task of pi-dispatch, applied on 3 Oct 2026", "as a page writes it: GitLab makes a link of web#12, to an issue of a repository of that name");
	assert.equal(names({ ...FIRST, at: null }, "github:acme/web"), "- #441, with pull request #447");
	assert.equal(names({ ref: FIRST.ref, title: "T", at: null }, "github:acme/web"), "- #441");
});

test("it stands between the person's text and their Done when, whose line it asks for", () => {
	const words = taskWordsOf({ title: "Two files again", body: "It is back.", doneWhen: `One file comes.\n${CAME_BACK_DONE}`, member: "github:acme/web" });
	const body = withCameBack(words.body, [FIRST], "github:acme/web");
	assert.match(body, /^It is back\.\n\n## It came back\n\n[\s\S]+pull request #447\n\n## Done when\n\n- One file comes\.\n- A test fails without the fix and passes with it\.$/);
	assert.match(withCameBack("Text.\n\n### done when:\n- x", [FIRST]), /^Text\.\n\n## It came back[\s\S]+\n\n### done when:\n- x$/);
	assert.match(withCameBack("Text about what is done when it is.", [FIRST]), /it is\.\n\n## It came back/, "a sentence is no heading");
	assert.ok(withCameBack(null, [FIRST]).startsWith("## It came back"));
	// One in a comment or a code block is no part of the text, and nothing is put in there.
	for (const [open, close] of [["<!--", "-->"], ["```text", "```"], ["~~~", "~~~"]]) {
		const hidden = `Text.\n\n${open}\nDone when\n- x\n${close}`;
		assert.ok(withCameBack(hidden, [FIRST]).startsWith(`${hidden}\n\n## It came back`), open);
		assert.ok(withCameBack(`${hidden}\n\nDone when\n- y`, [FIRST]).startsWith(`${hidden}\n\n## It came back`), open);
	}
});

test("what a task came from is kept for a year under its own name, read back clean, and a Valkey that is away says so", async () => {
	const kept = new Map();
	const redis = { set: async (key, value, px, ms) => void kept.set(key, { value, px, ms }), get: async (key) => kept.get(key)?.value ?? null };
	const store = makeCameBack({ redis, redact: publishRedactor(["hunter-secret-value"]) });
	assert.equal(await store.note("github:Acme/web#510", [FIRST, { ...SECOND, change: "Uses hunter-secret-value" }]), "ok");
	assert.deepEqual([...kept.keys()], [cameBackKey("github:acme/web#510")]);
	assert.equal(cameBackKey("github:acme/web#510"), "work:back:github:acme/web#510");
	assert.deepEqual([...kept.values()].map(({ px, ms }) => [px, ms]), [["PX", CAME_BACK_KEPT_MS]]);
	assert.ok(CAME_BACK_KEPT_MS > 10 * WORK_KEPT_MS, "a fault comes back after months, when its task's own record is long gone");
	assert.ok(!JSON.stringify([...kept.values()]).includes("hunter-secret-value"));
	const { tried } = await store.of("github:acme/WEB#510");
	assert.deepEqual(tried.map((t) => t.ref), [FIRST.ref, SECOND.ref]);
	assert.deepEqual(await store.of("github:acme/web#1"), { tried: [] });
	for (const value of ["{", "7", '{"v":2,"tried":[]}', '{"v":1,"tried":[{}]}']) {
		kept.set(cameBackKey("github:acme/web#2"), { value });
		assert.deepEqual(await store.of("github:acme/web#2"), { tried: [] }, value);
	}
	assert.deepEqual(await store.note("github:acme/web#3", []), { error: "tried-invalid" });
	const away = makeCameBack({ redis: { set: async () => { throw Object.assign(new Error("gone"), { code: "ECONNRESET" }); }, get: async () => { throw Object.assign(new Error("gone"), { code: "ECONNRESET" }); } } });
	assert.deepEqual([await away.note("github:acme/web#3", [FIRST]), await away.of("github:acme/web#3")], [{ error: "ECONNRESET" }, { error: "ECONNRESET" }]);
});
