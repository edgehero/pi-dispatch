import assert from "node:assert/strict";
import { test } from "node:test";
import { neverTakesEffect } from "@edgehero/pi-dispatch/never-takes-effect";
import { PR_ACTIONS, REVIEW_STATES, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { filterAzure } from "../src/filter-azure.mjs";
import { filterForgejo } from "../src/filter-forgejo.mjs";
import { filterGitLab } from "../src/filter-gitlab.mjs";
import { filter } from "../src/filter.mjs";
import { groupTriggers } from "../src/trigger-groups.mjs";

// Issue #1325 (REQ-WHAT-APPLIES): the proof that an earlier rule always takes a later one's events, held to what the
// four real filters do. Over small label sets the truth can be tried whole: every event there is, against every rule of a
// file. A claim for a rule some event does start is a false "never"; a rule no event starts and no claim names is a miss,
// and the misses the proof has on purpose are named below, one by one.

const FORGES = ["github", "gitlab", "forgejo", "azure"];
const LABELS = ["a", "b", "other"];
const subsets = (list) => list.reduce((all, item) => [...all, ...all.map((s) => [...s, item])], [[]]);
const LABEL_SETS = subsets(LABELS);
const named = (labels) => labels.map((name) => ({ name }));

/** The index of the rule that takes an event, by the forge's own filter, or null. */
const takes = {
	github(groups, { event, action, labels = [], number = 1, verdict, added }) {
		const item = { number, labels: named(labels), author_association: "OWNER", head: {}, base: {} };
		const review = event === "pull_request" && action === "review_submitted";
		const subset = { action: review ? "submitted" : action, sender: { id: 2 }, repository: { full_name: "acme/web" }, issue: item, pull_request: item, ...(added === undefined ? {} : { label: { name: added } }), ...(review ? { review: { state: verdict, body: "words", author_association: "OWNER" } } : {}) };
		return filter(review ? "pull_request_review" : event, subset, { triggers: groups }, 1, "d", true);
	},
	gitlab: (groups, { event, action, labels = [], number = 1 }) => filterGitLab({ objectKind: event === "pull_request" ? "merge_request" : "issue", action: event === "issues" ? "update" : action, user: { id: 2 }, project: { id: 1, path: "acme/web" }, target: { iid: number, labels: named(labels) }, labelChanges: { previous: [], current: named(labels) } }, groups.gitlab, groups.knownFlows, 1, true, "d"),
	forgejo: (groups, { event, action, labels = [], number = 1 }) => filterForgejo(event, { action, sender: { id: 2 }, repository: { full_name: "acme/web" }, issue: { number, labels: named(labels) }, pull_request: { number, labels: named(labels), head: {}, base: {} } }, groups.forgejo, groups.knownFlows, 1, true, "d"),
	azure: (groups, { event, action, labels = [], number = 1 }) => filterAzure({ eventType: event === "pull_request" ? `git.pullrequest.${action}` : "workitem.updated", actor: { id: "person" }, project: { name: "acme" }, repository: { name: "web" }, target: { number }, tags: named(labels), tagChanges: { previous: [], current: named(labels) } }, groups.azure, groups.knownFlows, { id: "self" }, true, "d"),
};
const indexOf = (result) => (result.enqueue ? result.job.trigger.matched.index : null);

const LABEL_ACTION = { github: "labeled", gitlab: "update", forgejo: "label_updated", azure: "updated" };
const CLOSE = { github: "closed", gitlab: "close", forgejo: "closed" };
const entry = (forge, on, run = {}) => ({ on, run: { kind: forge, flow: "fix", ...(forge === "azure" && on.type === "label" ? { repository: "web" } : {}), ...run } });
const documentOf = (triggers) => parseTriggersDocument(JSON.stringify({ version: 21, triggers }), "triggers.json").triggers;
const claimsOf = (triggers) => neverTakesEffect({ triggers, settings: {}, now: 0 }).notes.filter((n) => ["earlier-rule", "labels-contradict"].includes(n.reason));

/** The rules of a file no event of `events` starts, by the real filter, and the claims, each with what it says. */
function judged(forge, entries, events) {
	const triggers = documentOf(entries);
	const groups = groupTriggers(triggers);
	const started = new Set(events.map((event) => indexOf(takes[forge](groups, event))));
	const claims = claimsOf(triggers);
	for (const note of claims) {
		assert.ok(!started.has(note.index), `a false never: ${forge} ${JSON.stringify(entries.map((e) => e.on))} ${JSON.stringify(note)}`);
		for (const by of note.by ?? []) assert.ok(by < note.index && entries[by].on.type === entries[note.index].on.type, "an earlier rule of the same kind");
	}
	return { never: entries.flatMap((_, i) => (started.has(i) ? [] : [i])), claimed: claims.map((n) => n.index), claims };
}

/** A small seeded generator: the same files on every run, and no clock. */
function seeded(seed) {
	let state = seed;
	const next = (n) => {
		state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
		return (state >>> 16) % n;
	};
	return { next, pick: (list) => list[next(list.length)] };
}

const twoLabels = subsets(["a", "b"]);
const TESTS = twoLabels.flatMap((any) => twoLabels.flatMap((all) => twoLabels.map((none) => ({ ...(any.length ? { any } : {}), ...(all.length ? { all } : {}), ...(none.length ? { none } : {}) }))));
const positive = (test) => test.any !== undefined || test.all !== undefined;

for (const forge of FORGES) {
	// Issue #1852: GitHub says which label an event added, and the filter asks for it, so every label of a set is tried as that one.
	const each = (event) => (forge === "github" && event.action === "labeled" ? event.labels.map((added) => ({ ...event, added })) : [event]);
	const events = LABEL_SETS.flatMap((labels) => each({ event: "issues", action: LABEL_ACTION[forge], labels }));

	test(`${forge}: over every pair of label rules on two labels, the proof says exactly what the filter does`, () => {
		let claimed = 0;
		for (const first of TESTS.filter(positive)) {
			for (const second of TESTS.filter(positive)) {
				const got = judged(forge, [entry(forge, { type: "label", ...first }), entry(forge, { type: "label", ...second })], events);
				assert.deepEqual(got.claimed.sort(), got.never, JSON.stringify([first, second]));
				claimed += got.claimed.length;
			}
		}
		assert.ok(claimed > 500, "the proof was used");
	});

	test(`${forge}: and over files of three and four label rules, several together included`, () => {
		const { next, pick } = seeded(7);
		let together = 0, off = 0;
		for (let file = 0; file < 2500; file++) {
			// One in five is switched off (issue #1359): the filter gives it no event, and the proof neither blames it nor names it.
			const entries = Array.from({ length: 3 + next(2) }, () => ({ ...entry(forge, { type: "label", ...pick(TESTS.filter(positive)) }), ...(next(5) === 0 ? { off: true } : {}) }));
			const got = judged(forge, entries, events);
			for (const note of got.claims) for (const index of [note.index, ...(note.by ?? [])]) assert.notEqual(entries[index].off, true, "one that is off is in no note");
			assert.deepEqual(got.claimed.sort(), got.never.filter((index) => entries[index].off !== true));
			off += entries.filter((e) => e.off === true).length;
			together += got.claims.filter((n) => n.by?.length > 1).length;
		}
		// GitHub's are fewer since issue #1852: only the rules the added label belongs to can share in taking one.
		assert.ok(together >= (forge === "github" ? 8 : 11) && off > 500, `${together} rules are taken by several together, beside ${off} switched off`);
	});

	test(`${forge}: over pull request rules, per action, and on GitHub per review verdict`, () => {
		const { next, pick } = seeded(11);
		const actions = [...PR_ACTIONS[forge]].filter((action) => action !== CLOSE[forge]);
		const prEvents = actions.flatMap((action) => (action === "review_submitted" ? [...REVIEW_STATES] : [undefined]).flatMap((verdict) => LABEL_SETS.flatMap((labels) => each({ event: "pull_request", action, labels, verdict }))));
		let claimed = 0;
		for (let file = 0; file < 1200; file++) {
			const entries = Array.from({ length: 2 + next(3) }, () => {
				const own = subsets(actions)[1 + next(2 ** actions.length - 1)];
				const test = forge === "azure" ? {} : pick(TESTS);
				const needs = own.includes({ github: "labeled", forgejo: "label_updated" }[forge]);
				const verdicts = own.includes("review_submitted") && own.length === 1 && next(2) === 0 ? { reviewState: subsets([...REVIEW_STATES])[1 + next(7)] } : {};
				return entry(forge, { type: "pull_request", action: own, ...(needs && !positive(test) ? { any: ["a"] } : test), ...verdicts });
			});
			const got = judged(forge, entries, prEvents);
			claimed += got.claimed.length;
			// The one miss: rules for each known verdict hide a rule that names none from every review there is today, and a forge may
			// send a verdict this build does not know.
			const missed = got.never.filter((index) => !got.claimed.includes(index));
			for (const index of missed) assert.ok(entries[index].on.action.includes("review_submitted") && entries[index].on.reviewState === undefined, `missed: ${JSON.stringify(entries.map((e) => e.on))} rule ${index}`);
		}
		assert.ok(claimed > 50, `${claimed} claims`);
	});

	if (CLOSE[forge] === undefined) continue;
	test(`${forge}: over close rules, by number, and never for a one-shot's next event`, () => {
		const numbers = [undefined, 1, 2];
		const closes = [1, 2, 3].flatMap((number) => [{ event: "issues", action: CLOSE[forge], number }, { event: "pull_request", action: CLOSE[forge], number }]);
		// GitLab's issue close has an action of its own, where its label route reads an update.
		const closing = forge !== "gitlab" ? takes[forge] : (groups, e) => filterGitLab({ objectKind: e.event === "issues" ? "issue" : "merge_request", action: "close", user: { id: 2 }, project: { id: 1, path: "acme/web" }, target: { iid: e.number, labels: [] } }, groups.gitlab, groups.knownFlows, 1, true, "d");
		for (const type of ["issue", "pull_request"]) {
			for (const first of numbers) for (const second of numbers) for (const third of numbers) {
				const entries = [first, second, third].map((number) => entry(forge, { type, action: [CLOSE[forge]], ...(number === undefined ? {} : { number }) }));
				const triggers = documentOf(entries);
				const groups = groupTriggers(triggers);
				const started = new Set(closes.map((e) => indexOf(closing(groups, e))));
				assert.deepEqual(claimsOf(triggers).map((n) => n.index), entries.flatMap((_, i) => (started.has(i) ? [] : [i])), JSON.stringify([type, first, second, third]));
			}
		}
		const armed = [entry(forge, { type: "issue", action: [CLOSE[forge]], number: 1, once: true }), entry(forge, { type: "issue", action: [CLOSE[forge]], number: 1 })];
		assert.deepEqual(claimsOf(documentOf(armed)), [], "the one-shot takes one close");
		const spent = [{ ...armed[0], on: { ...armed[0].on, disarmed: { at: "2026-12-15T09:00:00Z" } } }, armed[1]];
		assert.equal(indexOf(closing(groupTriggers(documentOf(spent)), { event: "issues", action: CLOSE[forge], number: 1 })), 1, "and the next one is the later rule's");
		assert.deepEqual(claimsOf(documentOf(spent)), [], "a spent rule takes nothing");
	});
}

test("rules for each verdict there is today do not hide one that names none: a forge may send another", () => {
	const review = (reviewState) => entry("github", { type: "pull_request", action: ["review_submitted"], ...(reviewState ? { reviewState } : {}) });
	const each = [...REVIEW_STATES].map((state) => review([state]));
	assert.deepEqual(claimsOf(documentOf([...each, review()])), []);
	assert.deepEqual(claimsOf(documentOf([...each, review([...REVIEW_STATES])])).map((n) => [n.index, n.by]), [[3, [0, 1, 2]]], "one that names the three is hidden by them together");
	assert.deepEqual(claimsOf(documentOf([review(), review(["approved"])])).map((n) => n.index), [1]);
});

test("a rule a roadmap's drive starts is never called one that does not start", () => {
	const [first, second] = [entry("github", { type: "label", any: ["a"] }), entry("github", { type: "label", any: ["a"] }, { roadmapDrive: { project: "web" } })];
	assert.deepEqual(claimsOf(documentOf([first, { ...second, run: { ...second.run, roadmapDrive: undefined } }])).map((n) => n.index), [1]);
	assert.deepEqual(claimsOf(documentOf([first, second])), []);
});

test("rules of another forge or another kind hide nothing, and neither does a comment rule or a local command", () => {
	const label = (forge) => entry(forge, { type: "label", any: ["a"] });
	assert.deepEqual(claimsOf(documentOf([label("github"), label("forgejo"), label("gitlab")])), []);
	assert.deepEqual(claimsOf(documentOf([entry("github", { type: "comment", phrase: "@pi" }), entry("gitlab", { type: "comment", phrase: "@pi" }), label("github"), entry("github", { type: "pull_request", action: ["labeled"], any: ["a"] })])), []);
	const command = { on: { type: "label", forge: "github", id: "sweep", any: ["a"] }, run: { kind: "local", folder: "/srv/site", command: "sweep", worker: "mini1" } };
	assert.deepEqual(claimsOf(documentOf([label("github"), command, { ...command, on: { ...command.on, id: "sweep-2" } }])), []);
	assert.deepEqual(claimsOf(documentOf([{ ...command, on: { ...command.on, all: ["b"], none: ["b"] } }])), [{ reason: "labels-contradict", index: 0, labels: ["b"] }], "its labels can contradict each other all the same");
});

test("a proof that would look at too many label sets says nothing", () => {
	const none = Array.from({ length: 12 }, (_, i) => `n${i}`);
	const entries = [...none.map((label) => entry("github", { type: "label", any: ["a"], none: [label] })), entry("github", { type: "label", any: ["a"], none: none.slice(0, 1) })];
	const triggers = documentOf(entries);
	assert.deepEqual(claimsOf(triggers).map((n) => n.index), [12], "the same test as the first rule's");
	const all = documentOf([...none.map((label, i) => entry("github", { type: "label", any: ["a"], none: none.filter((_, j) => j !== i) })), entry("github", { type: "label", any: ["a"] })]);
	const notes = neverTakesEffect({ triggers: all, settings: {}, now: 0, stepsMax: 5 }).notes;
	assert.deepEqual(notes.filter((n) => n.index === 12), []);
});
