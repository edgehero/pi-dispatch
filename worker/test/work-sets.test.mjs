/**
 * What a change that spans repositories is (issue #1319): which tasks make a set, the order they merge in, and how it stands by its parts'
 * facts. The merge gate's side runs in work-set-start.integration.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMemberItem, knownSets, mergeOrder, partWordOf, repositoryOf, setOf, setOfParent, setOfPlan, setRecordOf, setStands } from "../src/work-sets.mjs";

const [API, WEB, OPS] = ["github:acme/api", "github:acme/web", "github:acme/ops"];
const MEMBERS = [API, WEB, OPS, "azure:shop/site"];
const part = (ref, ...needs) => ({ ref, needs });
const set = (parts, more = {}) => setOf({ id: `${API}#1`, parent: `${API}#1`, parts, members: MEMBERS, ...more });
const refs = (s) => s.parts.map((p) => p.ref);

test("a set needs two tasks in two repositories; one repository's tasks are none", () => {
	assert.equal(set([part(`${API}#2`)]), null);
	assert.equal(set([part(`${API}#2`), part(`${API}#3`), part("github:ACME/api#4")]), null);
	assert.deepEqual(refs(set([part(`${API}#2`), part(`${WEB}#3`)])), [`${API}#2`, `${WEB}#3`]);
});

test("one that another is blocked by goes first, and the rest keep the forge's order", () => {
	assert.deepEqual(refs(set([part(`${WEB}#3`, `${API}#2`), part(`${OPS}#9`), part(`${API}#2`)])), [`${OPS}#9`, `${API}#2`, `${WEB}#3`]);
	assert.deepEqual(refs(set([part(`${WEB}#3`, "github:Acme/API#2", "github:else/where#1"), part(`${API}#2`)])), [`${API}#2`, `${WEB}#3`], "in another case, and beside a need outside the set");
	assert.equal(mergeOrder([part("a", "b"), part("b", "a")]), null);
});

test("what can not merge as one says why, and is still a set", () => {
	const eight = Array.from({ length: 8 }, (_, i) => part(`${i % 2 ? API : WEB}#${i + 10}`));
	assert.equal(set(eight).why, null);
	assert.deepEqual([set([...eight, part(`${API}#99`)]).why, set([...eight, part(`${API}#99`)]).parts.length], ["too-many", 8]);
	assert.equal(set([part(`${API}#2`)], { more: true }).why, "too-many", "a list the forge cut short says nothing about the rest");
	assert.equal(set([1, 2, 3, 4, 5, 6].map((n) => part(`github:acme/r${n}#1`)), { members: [1, 2, 3, 4, 5, 6].map((n) => `github:acme/r${n}`) }).why, "too-many-repositories");
	assert.equal(set([part(`${API}#2`), part("github:other/repo#3")]).why, "outside");
	assert.equal(set([part(`${API}#2`, `${WEB}#3`), part(`${WEB}#3`, `${API}#2`)]).why, "cycle");
	assert.equal(set([part(`${API}#2`, `${API}#2`), part(`${WEB}#3`)]).why, null, "one that names itself waits for nobody");
});

test("an Azure DevOps work item is its project's, whichever repository of it is a member", () => {
	assert.equal(repositoryOf("azure:shop#7"), "azure:shop");
	assert.equal(isMemberItem("azure:Shop#7", MEMBERS), true);
	assert.equal(isMemberItem("azure:shopping#7", MEMBERS), false);
	assert.equal(isMemberItem("github:acme/apis#7", MEMBERS), false);
	assert.equal(isMemberItem("not a reference", MEMBERS), false);
});

const task = (n, member, more = {}) => ({ n, member, needs: [], state: "made", ref: `${member}#${n + 20}`, ...more });
const plan = (tasks, more = {}) => ({ id: "0123456789abcdef", state: "open", tasks, ...more });

test("a confirmed goal's tasks are a set, in the order they need each other", () => {
	const s = setOfPlan(plan([task(1, API), task(2, WEB, { needs: [1] }), task(3, OPS)]), MEMBERS);
	assert.deepEqual([s.id, s.plan, s.parent, refs(s)], ["plan:0123456789abcdef", "0123456789abcdef", null, [`${API}#21`, `${WEB}#22`, `${OPS}#23`]]);
	assert.equal(setOfPlan(plan([task(1, API), task(2, WEB)], { state: "asked" }), MEMBERS), null);
	assert.equal(setOfPlan(plan([task(1, API), task(2, WEB)], { state: "expired" }), MEMBERS), null);
	assert.equal(setOfPlan(null, MEMBERS), null);
});

test("a task whose issue nobody knows holds the set; a refused one, or one never made, is no part once the goal ended", () => {
	const lost = plan([task(1, API), task(2, WEB, { state: "unknown", ref: null })]);
	assert.deepEqual(setStands(setOfPlan(lost, MEMBERS), { factsOf: () => ({ pr: { state: "merged" } }) }).parts.map((p) => p.word), ["merged", "not-made"]);
	assert.equal(setOfPlan({ ...lost, state: "closed" }, MEMBERS), null);
	const refused = plan([task(1, API), task(2, WEB, { state: "refused", ref: null }), task(3, OPS)]);
	assert.deepEqual(refs(setOfPlan(refused, MEMBERS)), [`${API}#21`, `${OPS}#23`]);
});

const item = (ref, more = {}) => ({ ref, blockedBy: [], parent: null, children: [], ...more });

test("the project's last read knows its sets: a parent's list, a child that names it, and a goal first", () => {
	const items = [item(`${API}#1`, { children: [`${API}#2`, `${WEB}#3`] }), item(`${WEB}#3`, { parent: `${API}#1`, blockedBy: [`${API}#2`] }), item(`${OPS}#4`, { parent: "github:ACME/api#1" }), item(`${OPS}#8`)];
	const [one, ...rest] = knownSets({ members: MEMBERS, items });
	assert.deepEqual([one.id, refs(one), rest], [`${API}#1`, [`${API}#2`, `${WEB}#3`, `${OPS}#4`], []], "its closed child is in it, and each child once");
	const closedParent = knownSets({ members: MEMBERS, items: [item(`${API}#5`, { parent: `${OPS}#9` }), item(`${WEB}#6`, { parent: `${OPS}#9` })] });
	assert.deepEqual(closedParent.map((s) => s.id), [`${OPS}#9`]);
	const planned = plan([task(1, API, { ref: `${API}#2` }), task(2, WEB, { ref: `${WEB}#3` })]);
	assert.deepEqual(knownSets({ members: MEMBERS, items, plans: [planned] }).map((s) => s.id), ["plan:0123456789abcdef"], "a task is in one set");
	const many = item(`${API}#1`, { children: Array.from({ length: 20 }, (_, i) => `${API}#${i + 2}`) });
	assert.equal(knownSets({ members: MEMBERS, items: [many] })[0].why, "too-many", "a full list may be a cut one");
	assert.equal(setOfParent({ parent: `${API}#1`, children: [`${API}#1`, `${WEB}#3`], needsOf: () => [], members: MEMBERS }), null, "the parent is no part");
});

test("a part is a person's to merge once its checks passed and its gate or somebody says so", () => {
	const facts = (more = {}) => ({ itemState: "open", pr: { number: 5, state: "open", draft: false }, checks: { state: "passed" }, review: "approved", gate: null, mergeable: "clean", ...more });
	assert.equal(partWordOf(facts()), "person");
	assert.equal(partWordOf(facts({ review: "none", gate: { outcome: "would-merge" } })), "person");
	for (const [more, word] of [
		[{ review: "none" }, "not-approved"], [{ review: "none", gate: { outcome: "left" } }, "not-approved"], [{ gate: { outcome: "waiting" } }, "not-approved"], [{ review: "none", gate: { outcome: "waiting", reason: "parts-not-ready" } }, "not-approved"],
		// To the gate a part its own gate left is not ready until a person merged it.
		[{ gate: { outcome: "left", reason: "class-person" } }, "not-approved"],
		[{ checks: { state: "pending" } }, "checks"], [{ checks: null }, "checks"], [{ mergeable: "conflict" }, "conflict"],
		[{ pr: { state: "open", draft: true } }, "draft"], [{ pr: { state: "closed" } }, "closed"], [{ pr: { state: "merged" } }, "merged"],
		[{ pr: null }, "no-pull-request"], [{ pr: null, itemState: "closed" }, "closed"], [{ pr: { state: "merged" }, itemState: "closed" }, "merged"],
	]) assert.equal(partWordOf(facts(more)), word, JSON.stringify(more));
	assert.equal(partWordOf(null), "no-pull-request");
	// As a page says it: a person's to merge once somebody approved what its gate left, or its gate left it for its set alone, and a gate that waits is said.
	for (const [more, word] of [
		[{ gate: { outcome: "left", reason: "class-person" } }, "person"], [{ review: "none", gate: { outcome: "left", reason: "class-person" } }, "not-approved"], [{ review: "none", gate: { outcome: "left", reason: "parts-not-ready" } }, "person"],
		[{ review: "none", gate: { outcome: "left", reason: "set-partly-merged" } }, "person"], [{ gate: { outcome: "waiting", reason: "main-fails" } }, "gate-waits"], [{ checks: { state: "failed" }, gate: { outcome: "waiting" } }, "checks"], [{ review: "none", gate: null }, "not-approved"],
	]) assert.equal(partWordOf(facts(more), { page: true }), word, JSON.stringify(more));
});

test("a part said ready stays so for half an hour, and one that a person alone may merge makes the set theirs", () => {
	const s = set([part(`${API}#2`), part(`${WEB}#3`)]);
	const now = 10 * 3_600_000;
	const record = { merged: {}, marks: { [`${API}#2`]: { at: now - 30 * 60_000, merges: true }, "github:acme/WEB#3": { at: now, merges: true } } };
	const at = (r, factsOf) => { const { parts, ...rest } = setStands(s, { record: r, factsOf, now }); return { ...rest, words: parts.map((p) => p.word) }; };
	assert.deepEqual(at(record), { ready: true, byGate: true, next: `${API}#2`, words: ["ready", "ready"] });
	assert.deepEqual(setStands(s, { record, now: now + 1 }).ready, false, "a minute too long without a look");
	assert.deepEqual(at({ ...record, marks: { ...record.marks, [`${API}#2`]: { at: now, merges: false } } }).byGate, false);
	assert.deepEqual(at({ ...record, merged: { [`${API}#2`]: { by: "gate" } } }), { ready: true, byGate: true, next: `${WEB}#3`, words: ["merged", "ready"] });
	assert.equal(setStands({ ...s, why: "outside" }, { record, now }).ready, false);
	// A look at the forge after the gate's own says otherwise; one before it says nothing. What its checks say then is a page's to take, not the gate's.
	const seen = (more, lookedAt) => (ref) => (ref === `${WEB}#3` ? { itemState: "open", pr: { state: "open", draft: false }, checks: { state: "passed" }, review: "approved", gate: null, mergeable: "clean", lookedAt, ...more } : null);
	for (const [more, word] of [[{ pr: { state: "closed" } }, "closed"], [{ pr: { state: "open", draft: true } }, "draft"], [{ mergeable: "conflict" }, "conflict"], [{ pr: { state: "merged" } }, "merged"]]) {
		assert.deepEqual([at(record, seen(more, now + 1)).words[1], at(record, seen(more, now)).words[1]], [word, "ready"], word);
	}
	const pending = seen({ checks: { state: "pending" } }, now + 1);
	assert.deepEqual([at(record, pending).words[1], setStands(s, { record, now, factsOf: pending, page: true }).parts[1].word], ["ready", "checks"]);
});

test("a stored set this release can not read is none", () => {
	const good = { v: 1, id: `${API}#1`, state: "open", at: 1, why: null, parts: [part(`${API}#2`)], marks: {}, merged: {} };
	assert.deepEqual(setRecordOf(JSON.stringify(good)), good);
	for (const bad of [{ v: 2 }, { id: "x" }, { state: "?" }, { at: null }, { parts: null }, { marks: [] }, { why: "?" }]) assert.equal(setRecordOf(JSON.stringify({ ...good, ...bad })), null, JSON.stringify(bad));
	assert.equal(setRecordOf("{"), null);
});
