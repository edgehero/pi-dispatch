import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GITHUB_BLOCKED_BY_MEASURED, GITHUB_CROSS_REPO_LINK_MEASURED, PLAN_ASK_MS, PLAN_LINK_FORGES, PLAN_MOVING_MS, PLAN_SAME_MS, PLAN_TASKS_MAX, askedPlan, goalOf, issueTextOf, makePlans, needName, linkedBetween, planDigest, planIdOf, planLanes, planNeedsOf, planOf, planUntil, tidiedPlan } from "../src/goal-plan.mjs";
import { blockersOf, driveCandidate as candidateOf, openBlockers } from "../src/roadmap-drive.mjs";
import { makePlanTaker } from "../src/goal-plan-taker.mjs";
import { Octokit } from "@octokit/rest";
import { ITEM_LINKERS, ITEM_MAKERS } from "../src/new-task-forges.mjs";
import { ROADMAP_DONE_DAYS, readRoadmapItem, readRoadmapItems } from "../src/roadmap-items.mjs";
import { DONE_QUERY, ISSUES_QUERY, ITEM_QUERY, PULLS_QUERY, githubRoadmapDoneReader, githubRoadmapItemReader, githubRoadmapReader } from "../src/roadmap-items-github.mjs";
import { makeRoadmapCadence } from "../src/roadmap-cadence.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { openedForOf, taskBegun } from "../src/new-task-job.mjs";
import { workItemOf } from "../src/work-record.mjs";

// Every item of Now counts here as someone's say-so put it there; what drive makes of one that is not is roadmap-edit.test.mjs's.
const driveCandidate = (asked) => candidateOf({ persons: new Set(asked.roadmap.lanes.now), ...asked });

// Issue #1310 (REQ-NEW-TASK "A goal", INT-ROADMAP-STATE "Plans"): a goal of up to 8 tasks for one project, whose confirm opens
// the issues once each, links what waits on what, places them as the person's own moves, starts nothing, and keeps the goal
// moving while the plan is open.

const T0 = Date.parse("2026-12-20T09:00:00Z");
const MEMBERS = ["github:acme/api", "github:acme/api-docs", "gitlab:grp/ui", "forgejo:acme/web", "/srv/folder"];
const lab = JSON.parse(readFileSync(new URL("./fixtures/goal-lab/forgejo.json", import.meta.url), "utf8"));

const task = (title, member = "github:acme/api", needs = [], text = `${title}, in words.`) => ({ title, member, needs, text });

test("a goal is one project's words and 1 to 8 tasks, each with a title, a repository of it on a forge, earlier tasks it needs and a text", () => {
	const ok = goalOf({ goal: "  A customer can schedule an export.\r\n", by: "2027-01-15", tasks: [task("One"), task("Two", "github:acme/api-docs", [1]), task("Three", "gitlab:grp/ui", [2, 1])] }, { members: MEMBERS });
	assert.equal(ok.goal, "A customer can schedule an export.");
	assert.equal(ok.by, "2027-01-15");
	assert.deepEqual(ok.tasks.map((t) => [t.n, t.member, t.needs]), [[1, "github:acme/api", []], [2, "github:acme/api-docs", [1]], [3, "gitlab:grp/ui", [1, 2]]]);
	const refused = (fields, re) => assert.match(goalOf({ goal: "G", tasks: [task("One")], ...fields }, { members: MEMBERS }).refusal, re);
	refused({ goal: "" }, /say the goal/);
	refused({ goal: "x".repeat(601) }, /601 characters; it may hold 600/);
	refused({ goal: "use ghp_" + "a".repeat(36) }, /looks like a key/);
	refused({ goal: "a​b" }, /character nobody sees/);
	refused({ by: "2027-02-30" }, /By must be a date/);
	refused({ tasks: [] }, /at least one task/);
	refused({ tasks: Array.from({ length: PLAN_TASKS_MAX + 1 }, (_, i) => task(`T${i}`)) }, /at most 8 tasks; this one has 9/);
	refused({ tasks: [task("x".repeat(121))] }, /Task 1's title must be one line of 1 to 120/);
	refused({ tasks: [task("two\nlines")] }, /Task 1's title/);
	refused({ tasks: [task("One", "/srv/folder")] }, /Task 1's repository is not one of the project's on a forge/);
	refused({ tasks: [task("One", "github:other/repo")] }, /repository is not one of the project's/);
	refused({ tasks: [task("One"), task("Two", "github:acme/api", [2])] }, /Task 2 may need only tasks before it/);
	refused({ tasks: [task("One"), task("Two", "github:acme/api", [1, 1])] }, /each once/);
	refused({ tasks: [task("One", "github:acme/api", [], "x".repeat(4001))] }, /Task 1's text must be at most 4000/);
	refused({ tasks: [task("One", "github:acme/api", [], "token glpat-" + "a".repeat(20))] }, /Task 1's text holds what looks like a key, so nothing was made/);
	const picture = { id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/png", width: 40, height: 30, bytes: 600 };
	assert.deepEqual(goalOf({ goal: "G", tasks: [{ ...task("One"), pictures: [{ ...picture, says: "The page" }] }] }, { members: MEMBERS }).tasks[0].pictures, [{ ...picture, says: "The page" }]);
	refused({ tasks: [{ ...task("One"), pictures: [{ ...picture, says: `token glpat-${"a".repeat(20)}` }] }] }, /what stands under a picture of Task 1 holds what looks like a key, so nothing was made/);
	assert.match(goalOf({ goal: "G", tasks: [task("One", "/srv/folder")] }, { members: ["/srv/folder"] }).refusal, /no repository on a forge/);
});

test("the first tasks go into Now while it has room under its limit, the rest into Next, never past the limit", () => {
	assert.deepEqual(planLanes(4, { nowCount: 3, nowLimit: 5 }), ["now", "now", "next", "next"]);
	assert.deepEqual(planLanes(3, { nowCount: 0, nowLimit: 2 }), ["now", "now", "next"]);
	assert.deepEqual(planLanes(2, { nowCount: 5, nowLimit: 5 }), ["next", "next"], "a full Now puts every one into Next");
	assert.deepEqual(planLanes(2, { nowCount: 7, nowLimit: 5 }), ["next", "next"], "a Now already past it too");
});

test("what a task needs is GitHub's link in one repository and Forgejo's, and words in its text across GitHub repositories, on GitLab, Azure DevOps, between two forges and of an issue nobody knows", () => {
	assert.equal(GITHUB_BLOCKED_BY_MEASURED, true, "the owner's decision of 15 Dec, a link where it was measured first: measured on github.com on 2026-12-21");
	assert.equal(GITHUB_CROSS_REPO_LINK_MEASURED, false, "across two repositories only a user token was measured, not the App's token a host mints for one");
	assert.deepEqual(PLAN_LINK_FORGES, ["github", "forgejo"]);
	assert.deepEqual([linkedBetween("github:acme/api", "github:acme/api"), linkedBetween("github:acme/api", "github:Acme/API"), linkedBetween("github:acme/api-docs", "github:acme/api"), linkedBetween("forgejo:acme/web", "forgejo:acme/api"), linkedBetween("github:acme/api", "forgejo:acme/api"), linkedBetween("gitlab:grp/ui", "gitlab:grp/ui"), linkedBetween("/srv/folder", "/srv/folder")], [true, true, false, true, false, false, false]);
	const made = (n, member, number, more = {}) => ({ n, member, needs: [], state: "made", ref: `${member}#${number}`, ...more });
	const tasks = [made(1, "github:acme/api", 176, { id: 9001 }), made(2, "gitlab:grp/ui", 12), { n: 3, member: "github:acme/api", needs: [], state: "unknown" }, made(4, "github:acme/api", 179), made(5, "forgejo:acme/web", 3)];
	const t = (member, needs, text = "Do it.") => ({ n: 9, member, needs, text });
	assert.deepEqual(issueTextOf(t("github:acme/api", [1]), tasks), { text: "Do it.", linked: [1] }, "GitHub's link in one repository");
	assert.deepEqual(issueTextOf(t("github:acme/api-docs", [1]), tasks), { text: "Do it.\n\nNeeds acme/api#176", linked: [] }, "another repository's issue stands in the text until the App's token is measured across two");
	assert.deepEqual(issueTextOf(t("github:acme/api", [4]), tasks), { text: "Do it.\n\nNeeds #179", linked: [] }, "an issue whose own id is not known cannot be named by GitHub's link: its text says it");
	assert.deepEqual(issueTextOf(t("gitlab:grp/ui", [2]), tasks), { text: "Do it.\n\nNeeds #12", linked: [] });
	assert.deepEqual(issueTextOf(t("gitlab:grp/other", [2, 1]), tasks).text, "Do it.\n\nNeeds grp/ui#12 and acme/api#176 on GitHub");
	assert.deepEqual(issueTextOf(t("forgejo:acme/web", [5]), tasks), { text: "Do it.", linked: [5] });
	const unknown = issueTextOf(t("github:acme/api", [3]), [...tasks.slice(0, 2), { ...tasks[2], title: "Mail a link" }]);
	assert.equal(unknown.text, 'Do it.\n\nNeeds task 3 of this goal, "Mail a link", whose issue is not known');
	assert.equal(issueTextOf(t("gitlab:grp/ui", [2], ""), tasks).text, "Needs #12", "a task with no text of its own says only what it needs");
	assert.equal(needName("azure:Proj/repo", "azure:Proj#7"), "#7", "an Azure DevOps work item is its project's");
});

test("a stored plan reads back only in its own shape; one this release does not read is left alone", () => {
	const p = askedPlan({ id: "a".repeat(16), project: "api", goal: "G", by: null, tasks: goalOf({ goal: "G", tasks: [task("One"), task("Two", "github:acme/api", [1])] }, { members: MEMBERS }).tasks, who: { by: "ops" }, at: T0 });
	assert.deepEqual(planOf(JSON.stringify(p)), p);
	assert.equal(p.until, new Date(T0 + PLAN_MOVING_MS).toISOString(), "30 days after its confirm at most");
	for (const bad of [{ ...p, v: 2 }, { ...p, state: "started" }, { ...p, who: { by: "Not A Token" , via: "new-task" } }, { ...p, tasks: [] }, { ...p, tasks: [{ ...p.tasks[0], state: "made" }] }, { ...p, tasks: [p.tasks[1]] }, { ...p, extra: 1, tasks: [{ ...p.tasks[0], label: "pi:fix" }] }]) assert.equal(planOf(JSON.stringify(bad)), null);
	assert.equal(planOf("{"), null);
	// No host took it: expired, nothing made, its words gone.
	const expired = tidiedPlan(p, T0 + PLAN_ASK_MS + 1);
	assert.equal(expired.state, "expired");
	assert.deepEqual(expired.tasks.map((t) => [t.title, t.text]), [[undefined, undefined], [undefined, undefined]]);
	assert.equal(tidiedPlan(p, T0 + PLAN_ASK_MS), p);
});

test("issue #1707: a plan keeps the goal its tasks are for or the one it helps, never both, and the same words for another goal are another plan", () => {
	const { tasks } = goalOf({ goal: "G", tasks: [task("One")] }, { members: MEMBERS });
	const plan = (more) => askedPlan({ id: "a".repeat(16), project: "api", goal: "G", by: null, tasks, who: { by: "ops" }, at: T0, ...more });
	const [g, h] = ["g00000000000a", "p0123456789abcdef"];
	assert.deepEqual([plan({ aim: g }).aim, plan({ helps: h }).helps, "helps" in plan({ aim: g, helps: h }), "aim" in plan({})], [g, h, false, false]);
	for (const more of [{ aim: g }, { helps: h }]) assert.deepEqual(planOf(JSON.stringify(plan(more))), plan(more));
	for (const bad of ["x", 7, null, ""]) assert.equal(planOf(JSON.stringify({ ...plan({}), aim: bad })), null, String(bad));
	const digest = (more) => planDigest({ project: "api", goal: "G", tasks, ...more });
	assert.equal(new Set([digest({}), digest({ aim: g }), digest({ helps: g }), digest({ aim: h })]).size, 4);
	assert.equal(digest({ aim: null, helps: null }), digest({}), "a plan for no goal is named as it was before");
});

/** The plans hash and its one script, in memory, as SWAP_SCRIPT answers: 1 swapped, 0 not as read, -1 full. */
function memoryPlans() {
	const h = new Map();
	return {
		h,
		async hgetall() { return Object.fromEntries(h); },
		async hget(key, id) { return h.get(id) ?? null; },
		async eval(script, n, key, id, before, after, max) {
			const cur = h.get(id) ?? "";
			if (cur !== before) return 0;
			if (after === "") h.delete(id);
			else {
				if (cur === "" && h.size >= Number(max)) return -1;
				h.set(id, after);
			}
			return 1;
		},
	};
}

/** A roadmap store over plain state: the facts, the roadmap's compare and set, the pins and the audit rows. */
function memoryStore({ lanes = { now: [], next: [], later: [], notPlanned: [] }, facts = { at: new Date(T0 - 60_000).toISOString(), cut: false, repos: [], items: [] } } = {}) {
	const roadmap = { ...emptyRoadmap("api"), lanes };
	const s = { current: { id: roadmapId(roadmap), roadmap }, facts, pins: {}, audit: [], writes: [] };
	return {
		s,
		async current() { return structuredClone(s.current); },
		async pins() { return { ...s.pins }; },
		async items() { return structuredClone(s.facts); },
		async setItems(p, f) { s.facts = f; },
		record(row) { s.audit.push(row); },
		async write(p, { roadmap: next, expectedId, writer, row, touched }) {
			if (s.current.id !== expectedId) return { outcome: "stale" };
			s.current = { id: roadmapId(next), roadmap: next };
			s.writes.push({ writer, row, touched });
			return { outcome: "applied", id: s.current.id };
		},
	};
}

/** The work store's two writes a plan makes: who an issue was opened for, and its title. */
function memoryWork() {
	const records = new Map();
	const titles = new Map();
	return {
		records, titles,
		async update(item, change, { create } = {}) {
			assert.equal(create, true);
			const current = records.get(item) ?? {};
			const next = change(current);
			if (next === current) return "unchanged";
			records.set(item, next);
			return "ok";
		},
		async noteTitle(item, title) { titles.set(item, title); },
	};
}

function world({ lanes, facts, nowLimit = 2, mode = "keep", makeItem, linkItem } = {}) {
	let at = T0;
	const redis = memoryPlans();
	const plans = makePlans({ redis, now: () => at });
	const store = memoryStore({ lanes, facts });
	const work = memoryWork();
	const projects = [{ id: "api", members: MEMBERS, roadmap: { mode, nowLimit } }];
	const calls = { make: [], link: [], states: [] };
	let number = 175;
	const taker = makePlanTaker({
		plans, store, work, projects: () => projects, host: "mini1", now: () => at, log: () => {},
		makeItem: async (member, fields) => {
			// Claimed before its forge is asked, every time.
			const plan = JSON.parse([...redis.h.values()][0]);
			calls.states.push(plan.tasks.map((t) => t.state).join(","));
			calls.make.push({ member, ...fields });
			if (makeItem) return makeItem(member, fields, calls.make.length);
			number += 1;
			// GitHub's maker answers the issue's own id too, which its link names; the others' do not.
			return { number, actor: "41", ...(member.startsWith("github:") && { id: 9000 + number }) };
		},
		linkItem: async (member, number, blocker) => {
			calls.link.push({ member, number, blocker });
			if (linkItem) return linkItem(member, number, blocker);
		},
	});
	const add = async (tasks, more = {}) => {
		const got = goalOf({ goal: "A customer can schedule an export, and gets it by mail.", tasks, ...more }, { members: MEMBERS });
		assert.equal(got.refusal, undefined);
		const plan = askedPlan({ id: "c".repeat(16), project: "api", goal: got.goal, by: got.by, tasks: got.tasks, who: { by: "ops" }, at });
		assert.equal((await plans.add("api", plan)).outcome, "added");
		return plan.id;
	};
	const read = async () => (await plans.one("api", "c".repeat(16))).plan;
	return { redis, plans, store, work, taker, calls, add, read, tick: (ms = 0) => { at += ms; }, at: () => at, projects };
}

const four = () => [task("Keep an export schedule"), task("Mail a link", "github:acme/api", [1]), task("Run the due exports", "github:acme/api", [1, 2]), task("Document exports", "github:acme/api-docs", [3])];

test("a confirmed goal: each issue opened once, in order, claimed before its forge is asked; what it needs as GitHub's link; placed as the person's moves; nothing started and no label", async () => {
	const w = world({ lanes: { now: ["github:acme/api#100"], next: ["github:acme/api#101"], later: [], notPlanned: [] } });
	await w.add(four());
	await w.taker.take("api");
	const plan = await w.read();
	assert.equal(plan.state, "open");
	assert.deepEqual(w.calls.make.map((c) => [c.member, c.title]), [["github:acme/api", "Keep an export schedule"], ["github:acme/api", "Mail a link"], ["github:acme/api", "Run the due exports"], ["github:acme/api-docs", "Document exports"]]);
	assert.deepEqual(w.calls.states, ["taken,asked,asked,asked", "made,taken,asked,asked", "made,made,taken,asked", "made,made,made,taken"], "each claimed before its forge is asked");
	// GitHub's link, measured on github.com: what waits on what in one repository is linked by each earlier issue's own id, and the
	// text says nothing more of it; a need of another repository stands in the text until the App's token is measured across two.
	assert.deepEqual(w.calls.make.map((c) => c.body), ["Keep an export schedule, in words.", "Mail a link, in words.", "Run the due exports, in words.", "Document exports, in words.\n\nNeeds acme/api#178"]);
	assert.deepEqual(w.calls.link.map((l) => [l.member, l.number, l.blocker]), [
		["github:acme/api", 177, { repo: "acme/api", number: 176, id: 9176 }],
		["github:acme/api", 178, { repo: "acme/api", number: 176, id: 9176 }],
		["github:acme/api", 178, { repo: "acme/api", number: 177, id: 9177 }],
	]);
	assert.deepEqual(plan.tasks.map((t) => [t.linked ?? null, t.unlinked ?? null, t.texted ?? null]), [[null, null, null], [[1], null, null], [[1, 2], null, null], [null, null, [3]]], "the plan says each link written, and the need of another repository in the text");
	// One room in Now (its limit is 2 and it holds 1): task 1 there; the rest into Next, in order, after what is there.
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#100", "github:acme/api#176"]);
	assert.deepEqual(w.store.s.current.roadmap.lanes.next, ["github:acme/api#101", "github:acme/api#177", "github:acme/api#178", "github:acme/api-docs#179"]);
	assert.deepEqual(plan.tasks.map((t) => [t.ref, t.lane]), [["github:acme/api#176", "now"], ["github:acme/api#177", "next"], ["github:acme/api#178", "next"], ["github:acme/api-docs#179", "next"]]);
	assert.ok(w.store.s.writes.every((x) => x.writer.kind === "person" && x.writer.by === "ops" && x.row.ask === "plan" && x.row.plan === plan.id && x.touched.length === 1), "each placed as the person's own move, naming the plan");
	// Audited, one row before and one after each issue.
	assert.deepEqual(w.store.s.audit.map((r) => `${r.outcome}:${r.task}`), ["make:1", "made:1", "make:2", "made:2", "make:3", "made:3", "make:4", "made:4"]);
	// Whose it is: the person's confirm, for its follow-ups, and no run named, so nothing was started for it.
	for (const t of plan.tasks) {
		const [, kind, repo, n] = /^(\w+):(.+)#(\d+)$/.exec(t.ref);
		const record = w.work.records.get(workItemOf(kind, repo, { type: "issue", number: Number(n) }));
		assert.deepEqual(openedForOf(record), { by: "ops", at: Date.parse(t.madeAt), actor: "41", labels: [], jobId: null, options: [] });
		assert.equal(taskBegun(record), false);
	}
	assert.equal(w.work.titles.size, 4);
	// Its words are the forge's now; the goal's stay, for operators.
	assert.ok(plan.tasks.every((t) => t.title === undefined && t.text === undefined));
	assert.equal(plan.goal, "A customer can schedule an export, and gets it by mail.");
	// A second look makes nothing again.
	await w.taker.take("api");
	assert.equal(w.calls.make.length, 4);
});

test("a refused task keeps its words for Try this one again; one whose answer says nothing is never asked again, and a task that needs it names it in words", async () => {
	const w = world({ makeItem: async (member, fields, n) => {
		if (n === 2) throw Object.assign(new Error("x"), { status: 500 });
		if (n === 3) throw Object.assign(new Error("x"), { status: 403 });
		return { number: 300 + n, actor: "41", id: 9300 + n };
	} });
	await w.add([task("One"), task("Two"), task("Three"), task("Four", "github:acme/api", [2, 3])]);
	await w.taker.take("api");
	const plan = await w.read();
	assert.deepEqual(plan.tasks.map((t) => [t.state, t.why ?? null, t.status ?? null]), [["made", null, null], ["unknown", "no-answer", 500], ["refused", "forge-refused", 403], ["made", null, null]]);
	assert.deepEqual([plan.tasks[1].title, plan.tasks[1].text], ["Two", undefined], "not known: the forge may hold its text, and its title is what a later task names it by");
	assert.equal(plan.tasks[2].title, "Three", "refused: kept for Try this one again");
	assert.equal(w.calls.make[3].body, 'Four, in words.\n\nNeeds task 2 of this goal, "Two", whose issue is not known and task 3 of this goal, "Three", whose issue is not known');
	assert.deepEqual(w.calls.link, [], "no link names an issue nobody knows");
	await w.taker.take("api");
	assert.equal(w.calls.make.length, 4, "neither is asked again by itself");
	// Try this one again: the console asks for it once more, and it is made as a task of the same plan.
	const row = await w.plans.one("api", plan.id);
	assert.equal(await w.plans.swap("api", plan.id, row.raw, { ...plan, tasks: plan.tasks.map((t) => (t.n === 3 ? { ...t, state: "asked", why: undefined, status: undefined } : t)) }), "swapped");
	await w.taker.take("api");
	assert.deepEqual((await w.read()).tasks.map((t) => t.state), ["made", "unknown", "made", "made"]);
});

test("GitLab and Forgejo: words where the forge has no link here, the link where it does, and a link the forge refused is said", async () => {
	const w = world({ linkItem: async () => { throw Object.assign(new Error("x"), { status: 404 }); } });
	await w.add([task("A", "gitlab:grp/ui"), task("B", "gitlab:grp/ui", [1]), task("C", "forgejo:acme/web"), task("D", "forgejo:acme/web", [3, 2])]);
	await w.taker.take("api");
	const plan = await w.read();
	assert.equal(w.calls.make[1].body, "B, in words.\n\nNeeds #176");
	assert.equal(w.calls.make[3].body, "D, in words.\n\nNeeds grp/ui#177 on GitLab");
	assert.deepEqual(w.calls.link.map((l) => [l.member, l.blocker]), [["forgejo:acme/web", { repo: "acme/web", number: 178 }]]);
	assert.deepEqual([plan.tasks[3].unlinked, plan.tasks[3].texted, plan.tasks[1].texted], [[{ n: 3, status: 404 }], [2], [1]]);
});

test("a plan changed under the host between an issue's make and its links: the issue is said made, each link it did not write unlinked and what its text names texted, on GitHub and Forgejo alike", async () => {
	for (const [member, other, said] of [["github:acme/api", "github:acme/api-docs", "Needs acme/api-docs#302"], ["forgejo:acme/web", "gitlab:grp/ui", "Needs grp/ui#302 on GitLab"]]) {
		let w = null;
		w = world({ makeItem: async (m, fields, n) => {
			// A person's press lands while the forge makes task 3: the plan is no longer the one this host read.
			if (n === 3) {
				const [id, raw] = [...w.redis.h.entries()][0];
				w.redis.h.set(id, `${raw} `);
			}
			return { number: 300 + n, actor: "41", ...(m.startsWith("github:") && { id: 9300 + n }) };
		} });
		await w.add([task("A", member), task("B", other), task("C", member, [1, 2])]);
		await w.taker.take("api");
		const c = (await w.read()).tasks[2];
		assert.deepEqual([c.state, c.ref, c.unlinked, c.texted, c.linked], ["made", `${member}#303`, [{ n: 1 }], [2], undefined], member);
		assert.equal(w.calls.make[2].body, `C, in words.\n\n${said}`);
		assert.deepEqual(w.calls.link, [], "no link is written on a plan the host no longer holds as read");
	}
});

test("a host that took a plan and went quiet: what it was asking is not known and never asked again, and the rest is made", async () => {
	const w = world();
	const id = await w.add([task("One"), task("Two")]);
	const row = await w.plans.one("api", id);
	const stuck = { ...row.plan, state: "making", host: "mini2", takenAt: new Date(T0).toISOString(), tasks: [{ ...row.plan.tasks[0], state: "taken" }, row.plan.tasks[1]] };
	await w.plans.swap("api", id, row.raw, stuck);
	await w.taker.take("api");
	assert.equal((await w.read()).state, "making", "within its window the other host may still say");
	w.tick(15 * 60_000 + 1);
	await w.taker.take("api");
	const plan = await w.read();
	assert.deepEqual(plan.tasks.map((t) => [t.state, t.why ?? null]), [["unknown", "host-stopped"], ["made", null]]);
	assert.deepEqual(w.calls.make.map((c) => c.title), ["Two"]);
});

test("no host took it: expired, nothing made; a roadmap that is off takes nothing", async () => {
	const w = world({ mode: "off" });
	await w.add([task("One")]);
	await w.taker.take("api");
	assert.equal(w.calls.make.length, 0);
	w.tick(PLAN_ASK_MS + 1);
	w.projects[0].roadmap.mode = "keep";
	await w.taker.take("api");
	const plan = await w.read();
	assert.equal(plan.state, "expired");
	assert.equal(w.calls.make.length, 0);
});

/** An open plan's world: four issues made, two in Now (its limit) and two in Next, and a whole read after them. */
async function openWorld() {
	const w = world({ nowLimit: 2 });
	await w.add(four().map((t) => ({ ...t, needs: [] })));
	await w.taker.take("api");
	assert.deepEqual(w.store.s.current.roadmap.lanes, { now: ["github:acme/api#176", "github:acme/api#177"], next: ["github:acme/api#178", "github:acme/api-docs#179"], later: [], notPlanned: [] });
	const forge = (open) => { w.store.s.facts = { at: new Date(w.at()).toISOString(), cut: false, repos: [{ member: "github:acme/api", state: "read" }], items: open.map((ref) => ({ ref, member: "github:acme/api", kind: "issue" })) }; };
	return { ...w, forge };
}

test("keep the goal moving: one of its issues closed and Now has room, so its next one goes into Now as the person's placement, once for each that closed", async () => {
	const w = await openWorld();
	w.tick(60_000);
	// A read that began before the issues existed says nothing of them.
	w.store.s.facts = { at: new Date(T0 - 1).toISOString(), cut: false, repos: [], items: [] };
	await w.taker.take("api");
	assert.equal((await w.read()).tasks.filter((t) => t.closedAt).length, 0);
	// api#176 merged: Now holds api#177 alone.
	w.store.s.current.roadmap.lanes.now = ["github:acme/api#177"];
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.forge(["github:acme/api#177", "github:acme/api#178", "github:acme/api-docs#179"]);
	await w.taker.take("api");
	let plan = await w.read();
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#177", "github:acme/api#178"]);
	assert.deepEqual(plan.moved.map((m) => m.ref), ["github:acme/api#178"]);
	const last = w.store.s.writes.at(-1);
	assert.deepEqual([last.writer, last.row.from, last.row.to, last.row.plan, last.row.moving, last.touched], [{ kind: "person", by: "ops" }, "next", "now", plan.id, true, ["github:acme/api#178"]]);
	// One closed lets one in: a second look moves nothing more, even with room.
	w.store.s.current.roadmap.lanes.now = ["github:acme/api#177"];
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	await w.taker.take("api");
	assert.deepEqual((await w.read()).moved.length, 1);
	// A full Now waits: api#177 closes while Now is full, and the next goes in once there is room.
	w.store.s.current.roadmap.lanes.now = ["github:acme/api#178", "github:acme/api#300"];
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.forge(["github:acme/api#178", "github:acme/api-docs#179", "github:acme/api#300"]);
	await w.taker.take("api");
	assert.equal((await w.read()).moved.length, 1, "never past the Now limit");
	w.store.s.current.roadmap.lanes.now = ["github:acme/api#178"];
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	await w.taker.take("api");
	plan = await w.read();
	assert.deepEqual(plan.moved.map((m) => m.ref), ["github:acme/api#178", "github:acme/api-docs#179"]);
	// Every issue of it closed: done.
	w.forge(["github:acme/api#300"]);
	await w.taker.take("api");
	assert.equal((await w.read()).state, "done");
});

test("keep the goal moving passes over one a person moved, dropped or pinned, and a plan closes by itself after 30 days, moving nothing back", async () => {
	const w = await openWorld();
	w.store.s.pins["github:acme/api#178"] = "next";
	w.store.s.current.roadmap.lanes = { now: ["github:acme/api#177"], next: ["github:acme/api#178"], later: ["github:acme/api-docs#179"], notPlanned: [] };
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.tick(60_000);
	w.forge(["github:acme/api#177", "github:acme/api#178", "github:acme/api-docs#179"]);
	await w.taker.take("api");
	assert.equal((await w.read()).moved.length, 0, "api#178 is pinned and api-docs#179 a person put in Later");
	w.tick(PLAN_MOVING_MS);
	await w.taker.take("api");
	const plan = await w.read();
	assert.deepEqual([plan.state, plan.closedBy], ["closed", null]);
	assert.deepEqual(w.store.s.current.roadmap.lanes.later, ["github:acme/api-docs#179"]);
});

test("the cadence takes a project's plans on its tick, after its asks, for a roadmap this host keeps", async () => {
	const order = [];
	const cadence = makeRoadmapCadence({
		redis: { zrangebyscore: async () => [], hget: async () => null, hset: async () => {}, zrem: async () => 0 },
		projects: () => [{ id: "api", members: MEMBERS, roadmap: { mode: "keep" } }, { id: "off", members: [], roadmap: { mode: "off" } }],
		served: () => [{ data: { roadmap: { project: "api" } } }, { data: { roadmap: { project: "off" } } }],
		store: { last: async () => null },
		takeAsks: async (p) => order.push(`asks:${p}`),
		takePlans: async (p) => order.push(`plans:${p}`),
		now: () => T0,
	});
	await cadence.asks();
	await cadence.plans();
	assert.deepEqual(order, ["asks:api", "plans:api"]);
});

test("Forgejo's link, as it answered: one of the same repository and one of another, a link that is there already, and a repository whose dependencies are off", async () => {
	const posts = lab.calls.filter((c) => c.method === "POST" && c.path.endsWith("/dependencies"));
	const left = [...posts];
	const request = async (method, path, body) => {
		const call = left.shift();
		assert.deepEqual([method, path, body], [call.method, call.path, call.body]);
		if (call.status >= 400) throw Object.assign(new Error("x"), { status: call.status });
		return call.answer;
	};
	const link = ITEM_LINKERS.forgejo({ request });
	await link("acme/api", 2, { repo: "acme/api", number: 1 });
	await link("acme/api-docs", 1, { repo: "acme/api", number: 2 });
	await assert.rejects(link("acme/api", 2, { repo: "acme/api", number: 1 }), (e) => e.status === 500, "the same link twice: Forgejo answers 500, so it is never written again");
	await assert.rejects(link("acme/api", 2, { repo: "acme/api", number: 999 }), (e) => e.status === 404);
	await assert.rejects(link("acme/nodeps", 1, { repo: "acme/api", number: 1 }), (e) => e.status === 404, "dependencies off");
	// The links read back as the roadmap reads them: what blocks it, and what it blocks.
	assert.deepEqual(lab.results.readTwo.ok.item.blockedBy, [{ path: "acme/api", number: 1 }]);
	assert.deepEqual(lab.results.readTwo.ok.item.blocks, [{ path: "acme/api-docs", number: 1 }]);
	assert.deepEqual(Object.keys(ITEM_LINKERS).sort(), ["forgejo", "github"], "GitLab's and Azure DevOps' wait for their labs");
});

// ---- GitHub's "blocked by" link as github.com answered it (2026-12-21, row A of #1363) -----------------------------------------
// fixtures/roadmap-lab/github-blocked-by.json: the real writer, readers and plan taker over an Octokit request on two private lab
// repositories, with the gh login's user token (not the App's, not a job's), each call as it left and as GitHub answered. Replayed
// here through a real Octokit request, as start.mjs builds one, whose fetch answers each call from the file and refuses any other.
const ghLab = JSON.parse(readFileSync(new URL("./fixtures/roadmap-lab/github-blocked-by.json", import.meta.url), "utf8"));
const stepsOf = (calls, ...steps) => calls.filter((c) => steps.includes(c.step));
const numberOf = (ref) => Number(ref.split("#")[1]);

/** An Octokit request whose fetch answers from the recorded `calls`, each once, in any order: `{ request, sent, left }`. */
function replayGitHub(calls) {
	const left = [...calls];
	const sent = [];
	const fetch = async (url, init = {}) => {
		const u = new URL(String(url));
		const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
		const same = (c) => c.method === init.method && c.path === u.pathname + u.search && (c.query ? body?.query === ghLab.queries[c.query] && JSON.stringify(body.variables) === JSON.stringify(c.variables) : JSON.stringify(body) === JSON.stringify(c.body));
		const at = left.findIndex(same);
		if (at < 0) throw new Error(`no recorded answer for ${init.method} ${u.pathname}${u.search}`);
		const [call] = left.splice(at, 1);
		const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
		assert.deepEqual([headers.accept, headers["x-github-api-version"]], [call.accept, undefined], "sent as it was measured: no API version, which GitHub did not need");
		sent.push(call);
		return new Response(JSON.stringify(call.answer), { status: call.status, headers: { "content-type": "application/json; charset=utf-8", "x-github-api-version-selected": call.apiVersion } });
	};
	return { request: new Octokit({ request: { fetch } }).request, sent, left };
}

test("GitHub's link as github.com answered it (#1310): in one repository and across two, to a closed blocker, by the blocker's own id; the same link again stands, an issue blocked by itself is refused", async () => {
	const { issues } = ghLab;
	const blocker = (k) => ({ repo: issues[k].repo, number: issues[k].number, id: issues[k].id });
	const made = replayGitHub(stepsOf(ghLab.measure, "link:sameRepo", "link:crossRepo", "link:closedBlocker"));
	const link = ITEM_LINKERS.github({ request: made.request });
	assert.deepEqual(await link(issues.a.repo, issues.a.number, blocker("b")), { linked: true });
	assert.deepEqual(await link(issues.a.repo, issues.a.number, blocker("c")), { linked: true }, "a blocker of the other repository, by its own id");
	assert.deepEqual(await link(issues.f.repo, issues.f.number, blocker("e")), { linked: true }, "a blocker closed already");
	assert.deepEqual([made.left.length, made.sent.map((c) => c.status), made.sent.map((c) => c.apiVersion)], [0, [201, 201, 201], ["2022-11-28", "2022-11-28", "2022-11-28"]]);
	// A link's answer is the blocked issue, with its counts: a closed blocker is in the total and not among the open ones.
	assert.deepEqual(made.sent.map((c) => [c.answer.number, c.answer.issue_dependencies_summary.blocked_by, c.answer.issue_dependencies_summary.total_blocked_by]), [[issues.a.number, 1, 1], [issues.a.number, 2, 2], [issues.f.number, 0, 1]]);
	assert.ok(made.sent[0].answerKeys.includes("repository"));
	// The same link again and an issue blocked by itself: both a 422, told apart only by GitHub's English words.
	const said = (step) => stepsOf(ghLab.measure, step)[0];
	assert.deepEqual([said("link:again").status, said("link:self").status], [422, 422]);
	assert.match(said("link:again").answer.message, /Target issue has already been taken$/);
	assert.match(said("link:self").answer.message, /Target issue cannot be the same as the source issue$/);
	// No API version is needed: the list read named 2026-03-10 answers the same issues, ids and states as one named none.
	const [v2026, none] = [said("rest:aBlockedBy2026"), said("rest:aBlockedByAgain")];
	assert.deepEqual([v2026.apiVersionSent, v2026.apiVersion, none.apiVersionSent, none.apiVersion, said("rest:aBlockedBy2022").apiVersionSent], ["2026-03-10", "2026-03-10", null, "2022-11-28", "2022-11-28"]);
	assert.deepEqual(v2026.answer.map((i) => [i.id, i.number, i.state]), none.answer.map((i) => [i.id, i.number, i.state]));
	// Met again in the live check through the writer as corrected: the issue's own list is read, and a link it names stands.
	const live = ghLab.live.calls;
	const idOf = (n) => live.find((c) => c.step === "taker" && c.path.endsWith("/issues") && c.answer.number === n).answer.id;
	const [, t2, t3] = ghLab.live.plan.tasks.map((t) => numberOf(t.ref));
	const web = ghLab.live.plan.tasks[0].ref.replace(/^github:|#\d+$/g, "");
	const again = replayGitHub(stepsOf(live, "link:again"));
	assert.deepEqual(await ITEM_LINKERS.github({ request: again.request })(web, t3, { repo: web, number: t2, id: idOf(t2) }), { linked: true, already: true });
	assert.deepEqual(again.sent.map((c) => [c.method, c.status]), [["POST", 422], ["GET", 200]]);
	const self = replayGitHub(stepsOf(live, "link:self"));
	await assert.rejects(ITEM_LINKERS.github({ request: self.request })(web, t3, { repo: web, number: t3, id: idOf(t3) }), (e) => e.status === 422 && /cannot be the same as the source issue/.test(e.response?.data?.message));
	assert.deepEqual(self.sent.map((c) => [c.method, c.status]), [["POST", 422], ["GET", 200]], "its list read, which does not name it");
	// The list is matched by the blocker's own id, never its number: a 422 for api#18 while #19's list holds web#18, of the same
	// number and another id (the recorded answers, the POST's body made for the other id), is that 422.
	const [post, held] = stepsOf(live, "link:again");
	const otherId = idOf(t2) + 1;
	const byNumber = replayGitHub([{ ...post, body: { issue_id: otherId } }, held]);
	await assert.rejects(ITEM_LINKERS.github({ request: byNumber.request })(web, t3, { repo: ghLab.issues.c.repo, number: t2, id: otherId }), (e) => e.status === 422);
	assert.deepEqual([byNumber.sent.map((c) => c.method), held.answer.map((i) => [i.number, i.id === otherId])], [["POST", "GET"], [[t2, false]]]);
	// A 422 whose list cannot be read is that 422, never a link called written; one with no id sends nothing.
	const unread = replayGitHub(stepsOf(live, "link:again").filter((c) => c.method === "POST"));
	await assert.rejects(ITEM_LINKERS.github({ request: unread.request })(web, t3, { repo: web, number: t2, id: idOf(t2) }), (e) => e.status === 422 && /already been taken/.test(e.response?.data?.message));
	await assert.rejects(ITEM_LINKERS.github({ request: unread.request })(web, t3, { repo: web, number: t2 }), (e) => e.notSent === true);
	assert.equal(unread.sent.length, 1);
});

test("GitHub's links as drive reads them on github.com (#1310): both ways, across repositories, a closed blocker still listed and judged closed, with the readers' own queries", async () => {
	assert.deepEqual([ITEM_QUERY, ISSUES_QUERY, PULLS_QUERY, DONE_QUERY], [ghLab.queries.item, ghLab.queries.issues, ghLab.queries.pulls, ghLab.queries.done], "the queries sent are the ones measured: change one and measure again");
	const { issues } = ghLab;
	const ref = (k) => `github:${issues[k].repo}#${issues[k].number}`;
	const alone = replayGitHub(stepsOf(ghLab.measure, "graphql:a", "graphql:b", "graphql:c", "graphql:e", "graphql:f"));
	const one = (k) => readRoadmapItem({ member: `github:${issues[k].repo}`, ref: ref(k), readerFor: () => githubRoadmapItemReader({ request: alone.request }) });
	const a = await one("a");
	assert.deepEqual([a.item.blockedBy, a.item.linksUnread], [[ref("c"), ref("b")], undefined], "what blocks it, of the other repository and its own, read whole (totalCount 2)");
	assert.deepEqual((await one("b")).item.blocks, [ref("a")]);
	assert.deepEqual((await one("c")).item.blocks, [ref("a")], "what it blocks, read from the other repository");
	assert.deepEqual(await one("e"), { closed: true });
	assert.deepEqual(await readRoadmapItem({ member: "github:Acme/api", ref: "github:acme/api#2", readerFor: () => async () => ({ item: { number: 2, kind: "issue" } }) }).then((got) => got.item?.ref ?? got), "github:Acme/api#2", "a member spelled another way is the same one");
	assert.deepEqual((await one("f")).item.blockedBy, [ref("e")], "GitHub still lists a blocker that is closed");
	assert.equal(alone.left.length, 0);
	// The update's read of both repositories, and drive's judgement on it: a waits for b and c, both open; f's blocker is closed,
	// since its repository was read whole and does not hold it.
	const list = replayGitHub(stepsOf(ghLab.measure, "list:web", "list:api"));
	const members = [`github:${issues.a.repo}`, `github:${issues.c.repo}`];
	const facts = await readRoadmapItems({ members, readerFor: () => githubRoadmapReader({ request: list.request }), now: () => T0 });
	assert.deepEqual([facts.cut, list.left.length], [false, 0]);
	assert.deepEqual(blockersOf(ref("a"), { facts }), { open: [ref("c"), ref("b")], closed: [], unknown: [], many: false });
	assert.deepEqual(blockersOf(ref("f"), { facts }), { open: [], closed: [ref("e")], unknown: [], many: false });
	assert.deepEqual(driveCandidate({ roadmap: { lanes: { now: [ref("a"), ref("f")], next: [], later: [], notPlanned: [] } }, facts, servedMembers: new Set(members) }), { would: ref("f"), reason: "next-in-now" });
});

test("the live check on github.com, replayed (#1310): the real plan taker opens three issues and links the third to the second with nothing in its text; drive holds the third until the second closes", async () => {
	const live = ghLab.live.calls;
	const [r1, r2, r3] = ghLab.live.plan.tasks.map((t) => t.ref);
	const member = r1.replace(/#\d+$/, "");
	const repo = member.slice("github:".length);
	const { request, left } = replayGitHub(stepsOf(live, "taker"));
	const plans = makePlans({ redis: memoryPlans(), now: () => T0 });
	const store = memoryStore();
	const entry = { id: "lab-1310", members: [member], roadmap: { mode: "keep", nowLimit: 5 } };
	const taker = makePlanTaker({
		plans, store, work: memoryWork(), projects: () => [entry], host: "lab", now: () => T0,
		makeItem: (m, fields) => ITEM_MAKERS.github({ request })(repo, fields),
		linkItem: (m, number, blocker) => ITEM_LINKERS.github({ request })(repo, number, blocker),
	});
	const asked = live.filter((c) => c.step === "taker" && c.path.endsWith("/issues"));
	const goal = goalOf({ goal: "lab 1310 live check", tasks: asked.map((c, i) => ({ title: c.body.title, member, needs: i === 2 ? [2] : [], text: c.body.body })) }, { members: [member] });
	const plan = askedPlan({ id: "d".repeat(16), project: entry.id, goal: goal.goal, by: null, tasks: goal.tasks, who: { by: "ops" }, at: T0 });
	assert.equal((await plans.add(entry.id, plan)).outcome, "added");
	await taker.take(entry.id);
	// Every call the taker made on github.com, as it was sent there and no other: the third's text names nothing it needs.
	assert.equal(left.length, 0);
	const got = (await plans.one(entry.id, plan.id)).plan;
	assert.deepEqual(got.tasks.map((t) => [t.ref, t.state, t.linked ?? null, t.unlinked ?? null, t.texted ?? null, t.lane]), ghLab.live.plan.tasks.map((t) => [t.ref, t.state, t.linked ?? null, null, null, t.lane]));
	assert.deepEqual(store.s.current.roadmap.lanes.now, ghLab.live.lanes.now);
	// Drive, with tasks 1 and 2 worked, then with 2 closed: the link alone holds the third, no plan's need beside it.
	const roadmap = { lanes: ghLab.live.lanes };
	const served = new Set([member]);
	async function drive(step, busy) {
		const replay = replayGitHub(stepsOf(live, `read:${step}`, `one:${step}`));
		const since = stepsOf(live, `read:${step}`).find((c) => c.query === "done").variables.since;
		const facts = await readRoadmapItems({ members: [member], readerFor: () => githubRoadmapReader({ request: replay.request }), doneReaderFor: () => githubRoadmapDoneReader({ request: replay.request }), now: () => Date.parse(since) + ROADMAP_DONE_DAYS * 86_400_000 });
		const one = (ref) => readRoadmapItem({ member, ref, readerFor: () => githubRoadmapItemReader({ request: replay.request }) });
		const out = { candidate: driveCandidate({ roadmap, facts, busy, servedMembers: served }), blocker: await one(r2), blockedBy: (await one(r3)).item.blockedBy };
		assert.equal(replay.left.length, 0);
		return out;
	}
	const before = await drive("before", new Set([r1, r2]));
	assert.deepEqual(before.candidate, { would: null, reason: "waits-for-blockers", waits: { ref: r3, on: [r2] } });
	assert.deepEqual([before.blocker.item?.ref, before.blockedBy], [r2, [r2]], "the starter's own read alone: the blocker open");
	const after = await drive("after", new Set([r1]));
	assert.deepEqual(after.candidate, { would: r3, reason: "next-in-now" });
	assert.deepEqual([after.blocker, after.blockedBy], [{ closed: true }, [r2]], "closed, and still listed as its blocker");
});

// ---- the fixes of the reviews (issue #1310): drive waits, a close that stops a move, a person's move kept, and the bounds --------

test("drive waits for what blocks an item: task 2 needs task 1, both in Now, drive starts task 1 only; when 1 closes, 2 starts", () => {
	const R = (n) => `github:acme/api#${n}`;
	const roadmap = { lanes: { now: [R(176), R(177)], next: [], later: [], notPlanned: [] } };
	const fact = (n, more = {}) => ({ ref: R(n), member: "github:acme/api", kind: "issue", closes: [], blockedBy: [], ...more });
	const served = new Set(["github:acme/api"]);
	// A read of acme/api that holds every open item of it, and one cut short.
	const whole = [{ member: "github:acme/api", state: "read", count: 2 }];
	const cut = [{ member: "github:acme/api", state: "read", count: 2, cut: true }];
	const needs = planNeedsOf([{ id: "p".repeat(16), state: "open", tasks: [{ n: 1, state: "made", ref: R(176), needs: [] }, { n: 2, state: "made", ref: R(177), needs: [1] }] }]);
	assert.deepEqual([...needs], [[R(177), [R(176)]]]);
	const both = { items: [fact(176), fact(177)], repos: whole };
	assert.deepEqual(driveCandidate({ roadmap, facts: both, servedMembers: served, needs }), { would: R(176), reason: "next-in-now" });
	// Task 1 is worked: task 2 still waits for it, and the journal says which waits for which.
	assert.deepEqual(driveCandidate({ roadmap, facts: both, busy: new Set([R(176)]), servedMembers: served, needs }), { would: null, reason: "waits-for-blockers", waits: { ref: R(177), on: [R(176)] } });
	// Task 1 closed, and acme/api read whole: task 2 starts. In a read of acme/api cut short it is not known to be closed: task 2
	// is drive's to check, and the starter reads task 1 alone before its claim.
	assert.deepEqual(driveCandidate({ roadmap: { lanes: { now: [R(177)] } }, facts: { items: [fact(177)], repos: whole }, servedMembers: served, needs }), { would: R(177), reason: "next-in-now" });
	assert.deepEqual(driveCandidate({ roadmap: { lanes: { now: [R(177)] } }, facts: { items: [fact(177)], repos: cut }, servedMembers: served, needs }), { would: R(177), reason: "next-in-now", check: [R(176)] });
	assert.deepEqual(openBlockers(R(177), { facts: { items: [fact(177)], repos: cut, done: [{ ref: R(176) }] }, needs }), [], "what closed in the last 14 days is closed, a read cut short or not");
	// The forge's own "blocked by" too, and a need whose issue nobody knows never closes.
	assert.deepEqual(openBlockers(R(177), { facts: { items: [fact(177, { blockedBy: [R(9)] }), fact(9)], repos: whole } }), [R(9)]);
	const unknown = planNeedsOf([{ id: "q".repeat(16), state: "open", tasks: [{ n: 1, state: "unknown", needs: [] }, { n: 2, state: "made", ref: R(177), needs: [1] }] }]);
	assert.deepEqual(openBlockers(R(177), { facts: { items: [fact(177)], repos: whole }, needs: unknown }), [`unknown:${"q".repeat(16)}:1`]);
	// A plan that ended says nothing of what its issues need: Close plan lets an unknown need go.
	for (const state of ["closed", "done"]) assert.deepEqual([...planNeedsOf([{ id: "q".repeat(16), state, tasks: [{ n: 1, state: "refused", needs: [] }, { n: 2, state: "made", ref: R(177), needs: [1] }] }])], [], state);
	assert.deepEqual(driveCandidate({ roadmap: { lanes: { now: [R(177)] } }, facts: { items: [fact(177)], repos: whole }, servedMembers: served, needs: planNeedsOf([{ id: "q".repeat(16), state: "closed", tasks: [{ n: 1, state: "unknown", needs: [] }, { n: 2, state: "made", ref: R(177), needs: [1] }] }]) }), { would: R(177), reason: "next-in-now" });
});

test("drive judges a blocker by its own repository's read: one the project does not hold is checked, one long closed in a read never whole is too", () => {
	const fact = (ref, blockedBy = []) => ({ ref, member: "github:acme/api", kind: "issue", closes: [], blockedBy });
	const served = new Set(["github:acme/api"]);
	const now = (ref) => ({ lanes: { now: [ref], next: [], later: [], notPlanned: [] } });
	// acme/api read whole, but its item is blocked by acme/lib#5, a repository the project does not hold: no read of the project
	// sees it, so it is not closed by that read. Drive names it to check; the starter reads it alone (the next test).
	const other = { items: [fact("github:acme/api#50", ["github:acme/lib#5"])], done: [], repos: [{ member: "github:acme/api", state: "read" }] };
	assert.deepEqual(blockersOf("github:acme/api#50", { facts: other }), { open: [], closed: [], unknown: ["github:acme/lib#5"], many: false });
	assert.deepEqual(driveCandidate({ roadmap: now("github:acme/api#50"), facts: other, servedMembers: served }), { would: "github:acme/api#50", reason: "next-in-now", check: ["github:acme/lib#5"] });
	// A project whose read is never whole (200 open items): a blocker closed 20 days ago, which the forge keeps in the link and no
	// done read holds, does not stall the item for good; it too is the starter's to read.
	const never = { items: [fact("github:acme/api#50", ["github:acme/api#10"])], done: [], repos: [{ member: "github:acme/api", state: "read", cut: true }], cut: true };
	assert.deepEqual(driveCandidate({ roadmap: now("github:acme/api#50"), facts: never, servedMembers: served }), { would: "github:acme/api#50", reason: "next-in-now", check: ["github:acme/api#10"] });
	// One the starter found blocked waits, and the next of Now is tried; more than 20 blockers wait for a person.
	assert.deepEqual(driveCandidate({ roadmap: { lanes: { now: ["github:acme/api#50", "github:acme/api#51"] } }, facts: { ...never, items: [...never.items, fact("github:acme/api#51")] }, servedMembers: served, skip: new Map([["github:acme/api#50", ["github:acme/api#10"]]]) }), { would: "github:acme/api#51", reason: "next-in-now" });
	const many = Array.from({ length: 21 }, (_, i) => `github:acme/api#${300 + i}`);
	assert.equal(driveCandidate({ roadmap: now("github:acme/api#50"), facts: { items: [fact("github:acme/api#50", many)], repos: [{ member: "github:acme/api", state: "read" }] }, servedMembers: served }).reason, "waits-for-blockers");
});

test("Close plan stops a move the host already read: the plan's own write comes first, and a closed plan moves nothing", async () => {
	const w = await openWorld();
	w.tick(60_000);
	w.store.s.current.roadmap.lanes.now = ["github:acme/api#177"];
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.forge(["github:acme/api#177", "github:acme/api#178", "github:acme/api-docs#179"]);
	// A person's Close plan lands after the host read the plans and before it moves the next one.
	const current = w.store.current;
	let closed = false;
	w.store.current = async () => {
		if (!closed) {
			closed = true;
			const row = await w.plans.one("api", "c".repeat(16));
			await w.plans.swap("api", row.id, row.raw, { ...row.plan, state: "closed", closedBy: "ops", endedAt: new Date(w.at()).toISOString(), tasks: row.plan.tasks.map(({ title, text, ...t }) => t) });
		}
		return current();
	};
	await w.taker.take("api");
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#177"], "nothing moved into Now");
	assert.deepEqual([(await w.read()).state, (await w.read()).moved], ["closed", []]);
});

test("Keep the goal moving never puts back what a person moved: an item the plan put in Now and a person moved to Next stays there", async () => {
	const w = await openWorld();
	w.tick(60_000);
	// The plan put api#176 and api#177 in Now; a person moved api#177 to Next, and api#176 closed.
	w.store.s.current.roadmap.lanes = { now: [], next: ["github:acme/api#177", "github:acme/api#178", "github:acme/api-docs#179"], later: [], notPlanned: [] };
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.forge(["github:acme/api#177", "github:acme/api#178", "github:acme/api-docs#179"]);
	await w.taker.take("api");
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#178"], "api#178, which the plan put in Next, goes in; api#177 stays where the person put it");
	assert.deepEqual((await w.read()).moved.map((m) => [m.ref, m.why]), [["github:acme/api#178", "closed"]]);
});

test("a plan placed whole into Next while Now was full has its first go into Now once there is room, and only one", async () => {
	const w = world({ lanes: { now: ["github:acme/api#100", "github:acme/api#101"], next: [], later: [], notPlanned: [] } });
	await w.add([task("One"), task("Two"), task("Three")]);
	await w.taker.take("api");
	assert.deepEqual((await w.read()).tasks.map((t) => t.lane), ["next", "next", "next"]);
	w.tick(60_000);
	w.store.s.current.roadmap.lanes.now = ["github:acme/api#100"];
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.store.s.facts = { at: new Date(w.at()).toISOString(), cut: false, repos: [], items: ["github:acme/api#100", "github:acme/api#176", "github:acme/api#177", "github:acme/api#178"].map((ref) => ({ ref, member: "github:acme/api", kind: "issue" })) };
	await w.taker.take("api");
	await w.taker.take("api");
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#100", "github:acme/api#176"]);
	assert.deepEqual((await w.read()).moved.map((m) => [m.ref, m.why]), [["github:acme/api#176", "room"]]);
	// That move was the room's, not a close's: a person puts api#177 into Now, api#176 closes, and its close still moves api#178.
	w.tick(60_000);
	w.store.s.current.roadmap.lanes = { now: ["github:acme/api#177"], next: ["github:acme/api#178"], later: [], notPlanned: [] };
	w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
	w.store.s.facts = { at: new Date(w.at()).toISOString(), cut: false, repos: [], items: ["github:acme/api#177", "github:acme/api#178"].map((ref) => ({ ref, member: "github:acme/api", kind: "issue" })) };
	await w.taker.take("api");
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#177", "github:acme/api#178"]);
	assert.deepEqual((await w.read()).moved.map((m) => [m.ref, m.why]), [["github:acme/api#176", "room"], ["github:acme/api#178", "closed"]]);
});

test("the room rule moves one issue in a plan's life: a person who takes its issues out of Now again has said so, and nothing closed", async () => {
	const w = world({ nowLimit: 2 });
	await w.add([task("One"), task("Two"), task("Three"), task("Four")]);
	await w.taker.take("api");
	const open = ["github:acme/api#176", "github:acme/api#177", "github:acme/api#178", "github:acme/api#179"];
	const facts = () => ({ at: new Date(w.at()).toISOString(), cut: false, repos: [{ member: "github:acme/api", state: "read" }], items: open.map((ref) => ({ ref, member: "github:acme/api", kind: "issue" })) });
	const rounds = [];
	for (let round = 0; round < 3; round += 1) {
		// The person takes the plan's issues out of Now, to the end of Next: their own moves, and nothing closes.
		const lanes = w.store.s.current.roadmap.lanes;
		const mine = lanes.now.filter((ref) => open.includes(ref));
		w.store.s.current.roadmap.lanes = { ...lanes, now: lanes.now.filter((ref) => !mine.includes(ref)), next: [...lanes.next.filter((ref) => !mine.includes(ref)), ...mine] };
		w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
		w.tick(60_000);
		w.store.s.facts = facts();
		await w.taker.take("api");
		rounds.push((await w.read()).moved.length);
	}
	assert.deepEqual(rounds, [1, 1, 1], "one room move, and none after the person took it out again");
	assert.deepEqual((await w.read()).moved.map((m) => m.why), ["room"]);
});

test("an issue made while the plan changed under the host is never lost to it; openedFor is written first", async () => {
	let w;
	w = world({ makeItem: async (member, fields, n) => {
		// Something else writes the plan while the forge makes the issue: the host's next write finds it not as read.
		const row = await w.plans.one("api", "c".repeat(16));
		await w.plans.swap("api", row.id, row.raw, { ...row.plan, host: "elsewhere" });
		return { number: 400 + n, actor: "41" };
	} });
	await w.add([task("One")]);
	await w.taker.take("api");
	const plan = await w.read();
	assert.deepEqual([plan.tasks[0].state, plan.tasks[0].ref], ["made", "github:acme/api#401"]);
	assert.equal(w.work.records.size, 1, "whose it is, on its record");
});

test("a plan written straight into Valkey is acted on only within a confirm's bounds, and keeps the goal moving 30 days at most", () => {
	const base = askedPlan({ id: "d".repeat(16), project: "api", goal: "G", by: null, tasks: goalOf({ goal: "G", tasks: [task("One")] }, { members: MEMBERS }).tasks, who: { by: "ops" }, at: T0 });
	const bad = (t) => planOf(JSON.stringify({ ...base, tasks: [{ ...base.tasks[0], ...t }] }));
	assert.notEqual(bad({}), null);
	for (const t of [{ title: "x".repeat(121) }, { title: "two\nlines" }, { text: "ghp_" + "a".repeat(36) }, { text: "a\u0007b" }, { text: "x".repeat(4001) }, { member: "gitlab:grp/ui", text: "Fine.\n/close" }]) assert.equal(bad(t), null, JSON.stringify(t).slice(0, 60));
	assert.equal(planOf(JSON.stringify({ ...base, tasks: Array.from({ length: 9 }, (_, i) => ({ ...base.tasks[0], n: i + 1 })) })), null, "nine tasks");
	const long = { ...base, state: "open", until: new Date(T0 + 400 * 86_400_000).toISOString() };
	assert.equal(planUntil(long), T0 + PLAN_MOVING_MS);
	assert.match(goalOf({ goal: "G", tasks: [task("A", "gitlab:grp/ui", [], "Do it.\n  /assign @mona")] }, { members: MEMBERS }).refusal, /GitLab takes as a quick action/);
});

test("the same goal confirmed twice within 15 minutes is one plan: the second names the first", async () => {
	const w = world();
	const got = goalOf({ goal: "G", tasks: [task("One")] }, { members: MEMBERS });
	const digest = planDigest({ project: "api", ...got });
	assert.equal(planIdOf(digest, T0), planIdOf(digest, T0 + 1000));
	assert.notEqual(planIdOf(digest, T0), planIdOf(digest, T0 + PLAN_SAME_MS));
	const plan = askedPlan({ id: planIdOf(digest, T0), project: "api", goal: got.goal, by: null, tasks: got.tasks, who: { by: "ops" }, at: T0, digest });
	assert.equal((await w.plans.add("api", plan)).outcome, "added");
	const again = await w.plans.add("api", { ...plan, who: { by: "ops", via: "chat" } });
	assert.deepEqual([again.outcome, again.plan.who.via], ["same", "new-task"]);
});

test("a repository that left the project since the confirm makes nothing; a read cut short closes nothing", async () => {
	const w = world();
	await w.add([task("One"), task("Two", "github:acme/api-docs")]);
	w.projects[0].members = MEMBERS.filter((m) => m !== "github:acme/api-docs");
	await w.taker.take("api");
	assert.deepEqual((await w.read()).tasks.map((t) => [t.state, t.why ?? null]), [["made", null], ["refused", "member-gone"]]);
	w.tick(60_000);
	w.store.s.facts = { at: new Date(w.at()).toISOString(), cut: true, repos: [], items: [] };
	await w.taker.take("api");
	assert.equal((await w.read()).tasks[0].closedAt, undefined, "a read cut short says nothing of what closed");
});

test("issue #1697: each task of a goal has its own pictures: kept while the goal goes on, the issue's before its place on the board, and in its text as a number alone", async () => {
	const picture = { id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/png", width: 40, height: 30, bytes: 600, says: "The old list" };
	const w = world({ lanes: { now: [], next: [], later: [], notPlanned: [] } });
	const did = [];
	let failing = 2;
	const pictures = {
		hold: async (list, ms) => (did.push(["hold", list.length, ms > 86_400_000]), { gone: [] }),
		attach: async (item, list) => { if (failing > 0) { failing -= 1; return { error: "ECONNRESET" }; } did.push(["attach", item, list, w.store.s.current.roadmap.lanes.now.length + w.store.s.current.roadmap.lanes.next.length]); return { gone: [] }; },
	};
	await w.add([{ ...task("Keep an export schedule"), pictures: [picture] }, task("Mail a link")]);
	assert.deepEqual((await w.read()).tasks.map((t) => t.pictures?.length ?? 0), [1, 0]);
	await w.taker.take("api");
	assert.deepEqual([w.calls.make.length, (await w.read()).tasks[0].state], [0, "asked"], "a host that knows no pictures leaves the plan");
	const taker = makePlanTaker({ plans: w.plans, store: w.store, work: w.work, projects: () => w.projects, host: "mini2", now: w.at, log: () => {}, pictures, consoleUrl: null, makeItem: async (member, fields) => { w.calls.make.push(fields); return { number: 175 + w.calls.make.length, actor: "41", id: 1 }; }, linkItem: async () => {} });
	await taker.take("api");
	assert.deepEqual(did, [["hold", 1, true], ["attach", "github:acme/api#176", [picture], 0]], "tried again where Valkey did not answer, and nothing is on the board before it");
	assert.deepEqual(w.calls.make.map((c) => c.body), ["Keep an export schedule, in words.\n\n1 picture came with this task. It stays in pi-dispatch, for its operators.", "Mail a link, in words."]);
	const plan = await w.read();
	assert.deepEqual(plan.tasks.map((t) => [t.title, t.pictures]), [[undefined, undefined], [undefined, undefined]], "they go with its words");
	// One a form could not have made is refused whole.
	assert.match(goalOf({ goal: "G", tasks: [{ ...task("A"), pictures: [{ ...picture, digest: "x" }] }] }, { members: MEMBERS }).refusal, /pictures could not be read/);
});

const TRIED = { ref: "github:acme/api#90", title: "Exports twice", at: T0 - 86_400_000, pr: 95, change: "Waits 1 second" };

test("issue #1698: an issue that is there takes the place of a task: it gets the task's words as one comment, what needs it is linked to it, and it keeps its place, its author and its title", async () => {
	const ref = "github:acme/api#142";
	const before = { ref, member: "github:acme/api", kind: "issue", draft: false, updatedAt: 5, blockedBy: [], blocks: [], parent: null, children: [], closes: [], entered: 7, labels: ["mail"] };
	const w = world({ lanes: { now: ["github:acme/api#100", ref], next: [], later: [], notPlanned: [] }, nowLimit: 3, facts: { at: new Date(T0 - 60_000).toISOString(), cut: false, repos: [], items: [before] } });
	const comments = [];
	const cameBack = [];
	const parts = { openNow: async (at) => ({ scope: { kind: "github", repo: "acme/api" }, item: { id: 777, state: "open", at } }), addComment: async (scope, number, text) => void comments.push([scope.repo, number, text]), cameBack: { note: async (item, tried) => (cameBack.push([item, tried]), "ok") } };
	const host = (more = {}) => makePlanTaker({ plans: w.plans, store: w.store, work: w.work, projects: () => w.projects, host: "mini2", now: w.at, log: () => {}, ...parts, linkItem: async (member, number, blocker) => void w.calls.link.push({ member, number, blocker }), makeItem: async (member, fields) => { w.calls.make.push(fields); return { number: 175 + w.calls.make.length, actor: "41", id: 9001 }; }, ...more });
	await w.add([{ ...task("Mail a link"), use: ref }, { ...task("Run the due exports", "github:acme/api", [1]), back: [TRIED] }]);
	await w.taker.take("api");
	assert.deepEqual([w.calls.make.length, comments.length, (await w.read()).state], [0, 0, "asked"], "a host that cannot comment leaves the plan to one that can");
	await host().take("api");
	assert.deepEqual(comments, [["acme/api", 142, "**Mail a link**\n\nMail a link, in words."]]);
	assert.deepEqual(w.calls.make.map((c) => c.title), ["Run the due exports"]);
	assert.deepEqual(w.calls.link, [{ member: "github:acme/api", number: 176, blocker: { repo: "acme/api", number: 142, id: 777 } }]);
	const plan = await w.read();
	assert.deepEqual(plan.tasks.map((t) => [t.state, t.ref, t.lane, t.use, t.back, t.title]), [["made", ref, "now", ref, undefined, undefined], ["made", "github:acme/api#176", "now", undefined, undefined, undefined]]);
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, ["github:acme/api#100", ref, "github:acme/api#176"], "it stood in Now already, and stays there");
	assert.deepEqual(w.store.s.facts.items.find((i) => i.ref === ref), before, "what the board knew of it is not written over");
	assert.deepEqual([...w.work.records.keys(), ...w.work.titles.keys()], ["github:acme/api#176", "github:acme/api#176"], "nobody else becomes the one who opened it");
	assert.deepEqual(w.store.s.audit.map((r) => [r.outcome, r.task, r.ref]), [["comment", 1, ref], ["commented", 1, ref], ["make", 2, undefined], ["made", 2, "github:acme/api#176"]]);
	assert.deepEqual(cameBack, [["github:acme/api#176", [TRIED]]], "and what the other one was before is kept for it");
	await host().take("api");
	assert.equal(comments.length, 1);
});

/** A host that can comment and holds pictures, over the world `w`: what it wrote and what it gave an issue. */
function commenting(w, more = {}) {
	const comments = [];
	const given = [];
	const taker = makePlanTaker({
		plans: w.plans, store: w.store, work: w.work, projects: () => w.projects, host: "mini2", now: w.at, log: () => {},
		openNow: async () => ({ scope: { kind: "github", repo: "acme/api" }, item: { id: 777, state: "open" } }), addComment: async (scope, number, text) => void comments.push([number, text]),
		linkItem: async () => {}, makeItem: async () => ({ number: 176, actor: "41", id: 1 }),
		pictures: { hold: async () => ({ gone: [] }), attach: async (item) => (given.push(["in place of its own", item]), {}), attachMore: async (item, list) => (given.push(["beside its own", item, list.length]), {}) }, ...more,
	});
	return { taker, comments, given };
}

test("issue #1698: what a used issue has stays: its own pictures beside the task's, and its place in Now where another task of the goal stands in Next", async () => {
	const ref = "github:acme/api#142";
	const picture = { id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/png", width: 40, height: 30, bytes: 600 };
	const w = world({ lanes: { now: [ref, "github:acme/api#100"], next: [], later: [], notPlanned: [] } });
	const h = commenting(w);
	await w.add([task("First"), { ...task("Mail a link"), use: ref, pictures: [picture] }]);
	await h.taker.take("api");
	assert.deepEqual(h.given, [["beside its own", ref, 1]]);
	assert.deepEqual((await w.read()).tasks.map((t) => t.lane), ["next", "now"], "Now is full for the first, and the used one stood there");
	assert.deepEqual(w.store.s.current.roadmap.lanes.now, [ref, "github:acme/api#100"]);
	assert.ok(!w.store.s.writes.some((x) => x.touched.includes(ref)), "nothing of it was moved");
});

test("issue #1698: a used issue that the roadmap's own update put in Now is a person's from here on, so drive may start it; one a person put there is not moved", async () => {
	const ref = "github:acme/api#142";
	const stands = async ({ placed, mode = "drive", needs = false }) => {
		const w = world({ mode, nowLimit: 3, lanes: { now: [ref], next: [], later: [], notPlanned: [] } });
		w.projects[0].roadmap.alone = ["into-now"];
		w.store.s.current.placed = { [ref]: placed };
		await w.add([{ ...task("Mail a link"), use: ref }]);
		await commenting(w).taker.take("api");
		return [w.store.s.writes.map((x) => [x.writer.kind, x.row.from ?? null, x.row.to]), w.store.s.current.roadmap.lanes.now, (await w.read()).tasks[0].lane];
	};
	assert.deepEqual(await stands({ placed: "roadmap-job" }), [[["person", "now", "next"], ["person", "next", "now"]], [ref], "now"]);
	assert.deepEqual(await stands({ placed: "person" }), [[], [ref], "now"]);
	assert.deepEqual(await stands({ placed: "roadmap-job", mode: "keep" }), [[], [ref], "now"], "with no drive nothing starts from Now, so nothing is moved");
});

/** A drive roadmap whose own update put `USED` in Now, beside what `now` says, and the goal's tasks taken once. */
const USED = "github:acme/api#142", OTHER = "github:acme/api#100", MORE = "github:acme/api#101";
async function usedInNow({ now = [USED, OTHER], tasks = [task("First"), { ...task("Mail a link", "github:acme/api", [1]), use: USED }], refuse = null } = {}) {
	const w = world({ mode: "drive", nowLimit: 2, lanes: { now: [...now], next: [], later: [], notPlanned: [] } });
	w.projects[0].roadmap.alone = ["into-now"];
	w.store.s.current.placed = Object.fromEntries(now.map((ref) => [ref, "roadmap-job"]));
	const write = w.store.write.bind(w.store);
	w.store.write = async (p, args) => (await refuse?.(args)) ?? write(p, args);
	await w.add(tasks);
	let made = 175;
	const { taker } = commenting(w, { makeItem: async () => ({ number: (made += 1), actor: "41", id: made }) });
	await taker.take("api");
	const lanes = () => w.store.s.current.roadmap.lanes;
	const look = async (open) => {
		w.tick(60_000);
		w.store.s.facts = { at: new Date(w.at()).toISOString(), cut: false, repos: [{ member: "github:acme/api", state: "read" }], items: open.map((ref) => ({ ref, member: "github:acme/api", kind: "issue" })) };
		// What closed is on no lane any more, as the roadmap's own read leaves it.
		w.store.s.current.roadmap.lanes = Object.fromEntries(Object.entries(lanes()).map(([lane, refs]) => [lane, refs.filter((ref) => open.includes(ref))]));
		w.store.s.current.id = roadmapId(w.store.s.current.roadmap);
		await taker.take("api");
	};
	return { w, lanes, look, moves: () => w.store.s.writes.filter((x) => x.touched.includes(USED)).map((x) => [x.writer.kind, x.row.from ?? null, x.row.to]), tasks: async () => (await w.read()).tasks };
}

test("issue #1698: a used issue in Now holds up no task before it: it becomes a person's where it stood, and the first goes in once Now has room", async () => {
	const g = await usedInNow();
	assert.deepEqual((await g.tasks()).map((t) => t.lane), ["next", "now"], "Now is full for the first");
	assert.deepEqual(g.moves(), [["person", "now", "next"], ["person", "next", "now"]], "so drive may start it, whatever its goal's other tasks do");
	assert.deepEqual(g.lanes().now, [USED, OTHER], "where it stood");
	const first = (await g.tasks())[0].ref;
	await g.look([USED, OTHER, first]);
	assert.deepEqual(g.lanes().now, [USED, OTHER], "Now is full still");
	await g.look([USED, first]);
	assert.deepEqual([g.lanes().now, (await g.w.read()).moved.map((m) => [m.ref, m.why])], [[USED, first], [[first, "room"]]]);
	// With every task before it in Now, a used one there counts as the goal's, as any other.
	const other = await usedInNow({ now: [OTHER, MORE], tasks: [{ ...task("Mail a link"), use: OTHER }, task("Then"), task("Last")] });
	const [, then, last] = (await other.tasks()).map((t) => t.ref);
	await other.look([OTHER, then, last]);
	assert.deepEqual([other.lanes().now, other.lanes().next], [[OTHER], [then, last]]);
});

test("issue #1698: a task before a used issue that a person took out of Now lets nothing else in, and a move whose answer was lost counts once", async () => {
	const g = await usedInNow({ now: [USED], tasks: [task("First"), { ...task("Mail a link"), use: USED }, task("Last")] });
	const [first, , last] = (await g.tasks()).map((t) => t.ref);
	assert.deepEqual([g.lanes().now, g.lanes().next], [[USED, first], [last]]);
	const { lanes } = g.w.store.s.current.roadmap;
	Object.assign(lanes, { now: [USED], later: [first] });
	await g.look([USED, first, last]);
	assert.deepEqual([g.lanes().now, g.lanes().next, g.lanes().later], [[USED], [last], [first]], "their word, and nothing closed");
	// Of a roadmap write that throws, the item says whether it was made.
	for (const made of [true, false]) {
		let on = false;
		const h = await usedInNow({ now: [OTHER], tasks: [task("One"), task("Two"), task("Three")], refuse: async () => { if (on && !made) throw new Error("away"); return null; } });
		const refs = (await h.tasks()).map((t) => t.ref), write = h.w.store.write;
		h.w.store.write = async (p, args) => { const out = await write(p, args); if (on) throw new Error("its answer was lost"); return out; };
		assert.deepEqual(h.lanes().now, [OTHER, refs[0]]);
		on = true;
		await h.look([OTHER, refs[1], refs[2]]);
		on = false;
		assert.deepEqual([h.lanes().now, (await h.w.read()).moved.length], made ? [[OTHER, refs[1]], 1] : [[OTHER], 0]);
		h.w.projects[0].roadmap.nowLimit = 5;
		await h.look([OTHER, refs[1], refs[2]]);
		assert.deepEqual([h.lanes().now, (await h.w.read()).moved.length], [[OTHER, refs[1]], 1], "one went in for the one that closed");
	}
});

test("issue #1698: a used issue goes back into a Now that is over its limit, and one whose way back failed is one of Next, which goes in when there is room", async () => {
	const over = await usedInNow({ now: [OTHER, USED, MORE], tasks: [{ ...task("Mail a link"), use: USED }] });
	assert.deepEqual([over.lanes().now, over.lanes().next, over.moves().length], [[OTHER, USED, MORE], [], 2]);
	for (const failing of [() => ({ outcome: "stale" }), () => ({ outcome: "busy" }), () => { throw new Error("away"); }]) {
		const g = await usedInNow({ tasks: [{ ...task("Mail a link"), use: USED }], refuse: ({ row }) => (row.to === "now" && g0.on ? failing() : null) });
		assert.deepEqual([g.lanes().now, g.lanes().next, (await g.tasks())[0].lane], [[OTHER], [USED], "next"]);
		g0.on = false;
		await g.look([USED, OTHER]);
		assert.deepEqual(g.lanes().now, [OTHER, USED]);
		g0.on = true;
	}
});
const g0 = { on: true };

test("issue #1698: a machine that stopped at a used issue leaves the task on it, with its place and its pictures, and says that nobody knows of the comment", async () => {
	const ref = "github:acme/api#142";
	const picture = { id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/png", width: 40, height: 30, bytes: 600 };
	const w = world({ lanes: { now: [], next: [], later: [], notPlanned: [] }, nowLimit: 3 });
	const id = await w.add([{ ...task("Mail a link"), use: ref, pictures: [picture] }, task("Run the exports", "gitlab:grp/ui", [1])]);
	const row = await w.plans.one("api", id);
	await w.plans.swap("api", id, row.raw, { ...row.plan, state: "making", host: "mini1", takenAt: new Date(T0).toISOString(), tasks: [{ ...row.plan.tasks[0], state: "taken" }, row.plan.tasks[1]] });
	w.tick(15 * 60_000 + 1);
	await commenting(w, { pictures: null }).taker.take("api");
	assert.equal((await w.read()).state, "making", "a host that holds no pictures leaves it to one that does");
	const made = [];
	const h = commenting(w, { makeItem: async (member, fields) => (made.push(fields.body), { number: 176, actor: "41" }) });
	await h.taker.take("api");
	const plan = await w.read();
	assert.deepEqual([h.comments, h.given], [[], [["beside its own", ref, 1]]], "the comment is never written a second time");
	assert.deepEqual(plan.tasks.map((t) => [t.state, t.ref, t.lane, t.unsaid]), [["made", ref, "now", true], ["made", "gitlab:grp/ui#176", "now", undefined]]);
	assert.match(made[0], /Needs acme\/api#142 on GitHub$/, "and what needs it names it");
});

test("issue #1698: a comment names an earlier task by its number alone, since a phrase in its title would start an automation from there", () => {
	const tasks = [{ n: 1, member: "github:acme/api", title: "Ask @pi for help", needs: [], state: "unknown" }, { n: 2, member: "github:acme/api", title: "Mail a link", text: "By mail.", needs: [1] }];
	assert.equal(issueTextOf(tasks[1], tasks).text, 'By mail.\n\nNeeds task 1 of this goal, "Ask @pi for help", whose issue is not known');
	assert.equal(issueTextOf({ ...tasks[1], use: "github:acme/api#142" }, tasks).text, "By mail.\n\nNeeds task 1 of this goal, whose issue is not known");
});

test("issue #1698: an issue that is closed or not read gets nothing and can be tried again; a comment whose answer says nothing is written once and said", async () => {
	const ref = "github:acme/api#142";
	const cases = [
		[{ openNow: async () => ({ why: "not-open" }) }, { state: "refused", why: "not-open" }, 0],
		[{ openNow: async () => { throw Object.assign(new Error("away"), { code: "ECONNRESET" }); } }, { state: "refused", why: "unread" }, 0],
		[{ addComment: async () => { throw Object.assign(new Error("no"), { notSent: true }); } }, { state: "refused", why: "no-credential" }, 1],
		[{ addComment: async () => { throw Object.assign(new Error("no"), { status: 403 }); } }, { state: "refused", why: "forge-refused" }, 1],
		[{ addComment: async () => { throw Object.assign(new Error("?"), { status: 502 }); } }, { state: "made", unsaid: true }, 1],
	];
	for (const [part, want, asked] of cases) {
		const w = world({ lanes: { now: [], next: [], later: [], notPlanned: [] } });
		let writes = 0;
		const addComment = async (...at) => { writes += 1; await part.addComment?.(...at); };
		const taker = makePlanTaker({ plans: w.plans, store: w.store, work: w.work, projects: () => w.projects, host: "mini2", now: w.at, log: () => {}, openNow: part.openNow ?? (async () => ({ scope: {}, item: {} })), addComment, makeItem: async () => assert.fail("no issue is opened"), linkItem: async () => {} });
		await w.add([{ ...task("Mail a link"), use: ref }]);
		await taker.take("api");
		await taker.take("api");
		const [t] = (await w.read()).tasks;
		assert.deepEqual({ state: t.state, ...(t.why && { why: t.why }), ...(t.unsaid && { unsaid: true }) }, want, JSON.stringify(want));
		assert.deepEqual([writes, t.title === undefined, t.use], [asked, want.state === "made", ref], "its words stay for Try this one again, and it is asked once");
	}
});

test("issue #1698: an issue is used for one task of its own repository, never for one that came back, and an Azure DevOps one by its project", () => {
	const judged = (tasks, members = MEMBERS) => goalOf({ goal: "G", tasks }, { members });
	assert.deepEqual(judged([{ ...task("One"), use: "github:acme/api#142" }]).tasks[0].use, "github:acme/api#142");
	assert.equal(judged([{ ...task("One", "azure:Shop/web"), use: "azure:Shop#142" }], ["azure:Shop/web"]).tasks[0].use, "azure:Shop#142");
	for (const use of ["github:acme/api-docs#142", "github:acme/api!142", "github:acme/api#0", "142", 7]) assert.match(judged([{ ...task("One"), use }]).refusal, /must be one of its repository/, String(use));
	assert.match(judged([{ ...task("One"), use: "github:acme/api#142", back: [TRIED] }]).refusal, /must be one of its repository/);
	assert.match(judged([{ ...task("One"), use: "github:acme/api#142" }, { ...task("Two"), use: "github:acme/api#142" }]).refusal, /takes the place of Task 2 and of task 1/);
	assert.match(judged([{ ...task("One"), back: [{}] }]).refusal, /what Task 1 was before could not be read/);
	const plan = (one, more = {}) => ({ ...askedPlan({ id: "a".repeat(16), project: "api", goal: "G", by: null, tasks: judged([{ ...task("One"), ...one }]).tasks, who: { by: "ops" }, at: T0 }), ...more });
	const used = plan({ use: "github:acme/api#142" });
	for (const p of [used, plan({ back: [TRIED] })]) assert.deepEqual(planOf(JSON.stringify(p)), p);
	const change = (p, t) => JSON.stringify({ ...p, tasks: [{ ...p.tasks[0], ...t }] });
	for (const bad of [change(used, { use: "github:other/x#1" }), change(used, { unsaid: true }), change(used, { state: "made", ref: "github:acme/api#143" }), change(plan({}), { back: [] }), change(plan({}), { unsaid: true })]) assert.equal(planOf(bad), null, bad);
	assert.notEqual(planDigest({ project: "api", goal: "G", tasks: used.tasks }), planDigest({ project: "api", goal: "G", tasks: plan({}).tasks }), "the same words for a new issue are another plan");
});
