import assert from "node:assert/strict";
import { test } from "node:test";
import { councilId } from "../src/council-record.mjs";
import { COUNCIL_ROADMAP_MAX, councilRoadmapOutcome, councilRoadmapRequestOf, makeRoadmapRequests } from "../src/council-roadmap.mjs";
import { requestReadable } from "../src/council-context.mjs";
import { pointsElsewhere } from "../src/council-request.mjs";
import { goalsDigest, roadmapAskOf, roadmapRequestId, settledRequests } from "../src/roadmap-request.mjs";
import { agreed, BASE, convention, councilWorld, NOW, oneClass, outputOf, settingsOf } from "./helpers/council-world.mjs";

// Issue #1242: a roadmap's requests go to its project's council. What a request is, what became of it, and one whole council over
// each kind, with the roadmap store's answers as plain objects. The store itself is in roadmap-store.integration.test.mjs.

const REF = "github:acme/api#12";
const into = (over = {}) => ({ kind: "into-now", ref: REF, from: "next", to: "now", why: "Every open export bug waits for it.", ...over });
const goals = (text = "Ship exports by March.") => ({ kind: "goals", text });
const proposal = (requests, over = {}) => ({ basis: "b", roadmap: null, requests, changes: [], at: new Date(NOW - 60_000).toISOString(), jobId: "cron-roadmap-1", ...over });
const ROADMAP = settingsOf({ mandate: { classes: ["convention", "roadmap"], gates: [] } });

/** A world whose project keeps a roadmap: `state` is what its store answers, moved by a test. */
async function roadmapWorld({ requests = [into()], settings = ROADMAP, roadmap = { mode: "keep", goals: "Keep it running." }, decisions } = {}) {
	const state = { proposal: proposal(requests), items: { items: [{ ref: REF, kind: "issue" }] }, answers: [], log: [], down: false };
	const answer = (value) => { if (state.down) throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); return structuredClone(value); };
	const store = { proposal: async () => answer(state.proposal), items: async () => answer(state.items), answers: async () => answer(state.answers), log: async () => answer(state.log) };
	const projects = [];
	const world = await councilWorld({ settings, ...(decisions === undefined ? {} : { decisions }), runtime: { roadmapRequests: makeRoadmapRequests({ store, projects: () => projects }) } });
	world.projects[0].roadmap = roadmap;
	projects.push(...world.projects);
	world.item = { title: "Exports stop at 1,000 rows", body: "Page through them.", state: "open", comments: [], older: 0 };
	const job = { kind: "local", trigger: { type: "cron", id: "roadmap" } };
	return Object.assign(world, { state, liveProjects: projects, told: () => world.runtime.afterRoadmap({ job, project: "api" }), update: async () => (await world.runtime.afterRoadmap({ job, project: "api" })).asked, idOf: (request) => councilId({ kind: "roadmap", id: roadmapRequestId("api", roadmapAskOf(request)) }) });
}
const all = (choice) => outputOf(agreed(choice), { classed: convention("product") });

test("a request is named by what it would change, so the next update's same request is the same one, and another change is not", () => {
	const id = (request, project = "api") => roadmapRequestId(project, roadmapAskOf(request));
	assert.equal(id(into()), id(into({ why: "In other words." })));
	const others = [into({ ref: "github:acme/api#13" }), into({ from: "later" }), into({ from: null }), { ...into(), kind: "drop", to: "notPlanned" }, goals()];
	assert.equal(new Set([id(into()), ...others.map((r) => id(r)), id(into(), "web"), id(goals("Others."))]).size, others.length + 3);
	for (const bad of [null, {}, { kind: "later-kind", ref: REF, from: "next", to: "now" }, into({ ref: "acme/api" }), into({ to: "soon" }), into({ from: "soon" }), goals(" "), goals(null)]) assert.equal(roadmapAskOf(bad), null, JSON.stringify(bad));
	assert.deepEqual(settledRequests("api", proposal([into(), goals()]), proposal([goals()])), [id(into())]);
	assert.deepEqual(settledRequests("api", proposal([into(), goals()]), null), [id(into()), id(goals())]);
	assert.deepEqual(settledRequests("api", null, proposal([into()])), []);
});

test("each kind of request reads as a question with two named answers, whole and pointing nowhere else", async () => {
	const requests = [into(), into({ kind: "out-of-now", from: "now", to: "next", why: undefined }), into({ kind: "drop", from: "later", to: "notPlanned" }), into({ kind: "add-later", from: null, to: "later" }), goals()];
	const world = await roadmapWorld({ requests });
	const views = (await makeRoadmapRequests({ store: { proposal: async () => world.state.proposal, items: async () => world.state.items }, projects: () => world.projects }).waiting("api")).map(councilRoadmapRequestOf);
	assert.deepEqual(views.map((v) => [v.ask, v.choices.map((c) => `${c.key}: ${c.label}`)]), [
		["Move this item from Next to Now?", ["apply: Move it to Now", "keep: Keep it in Next"]],
		["Move this item from Now to Next?", ["apply: Move it to Next", "keep: Keep it in Now"]],
		["Drop this item from the roadmap, to Not planned?", ["apply: Drop it", "keep: Keep it in Later"]],
		["Put this item on the roadmap, in Later?", ["apply: Move it to Later", "keep: Leave it off the roadmap"]],
		["Change the goals of this project's roadmap to the new ones here?", ["apply: Take the new goals", "keep: Keep the goals as they are"]],
	]);
	for (const view of views) {
		assert.ok(requestReadable(view), view.ask);
		assert.equal(pointsElsewhere(view), false, `${view.ask} ${JSON.stringify(view.fields)}`);
		assert.equal(view.kind, "roadmap");
	}
	assert.deepEqual([views[0].item, views[0].source, views[0].runId], [REF, { kind: "github", repo: "acme/api", target: { type: "issue", number: 12 } }, "cron-roadmap-1"]);
	// The goals are about no item: the members read the project's first repository, and the goals as they are beside the new ones.
	assert.deepEqual([views[4].item, views[4].source, views[4].fields.details], [null, { kind: "github", repo: "acme/api" }, [{ title: "The goals now", body: "Keep it running." }]]);
	// A pull request on a forge where both share their numbers is told apart by the last read, and one on GitLab by its mark.
	world.state.items = { items: [{ ref: REF, kind: "pr" }] };
	const [pull] = await makeRoadmapRequests({ store: { proposal: async () => world.state.proposal, items: async () => world.state.items }, projects: () => world.projects }).waiting("api");
	assert.equal(pull.source.target.type, "pull_request");
	// A project of folders alone has no repository to read for its goals, so they stay its person's.
	const folders = makeRoadmapRequests({ store: { proposal: async () => proposal([goals()]), items: async () => null }, projects: () => [{ id: "api", members: ["/srv/api"], roadmap: { mode: "keep" } }] });
	assert.deepEqual((await folders.waiting("api")).map(councilRoadmapRequestOf), [null]);
});

test("a move into Now goes through a whole council: asked with the update as its run, voted on, and counted by its kind", async () => {
	const world = await roadmapWorld();
	assert.equal(await world.update(), 1);
	const id = world.idOf(into());
	const record = await world.store.stored(id);
	assert.deepEqual([record.state, record.request.kind, record.request.runId, record.request.item, record.request.change, record.baseSha], ["queued", "roadmap", "cron-roadmap-1", REF, roadmapAskOf(into()), BASE]);
	assert.equal((await world.store.read(id)).request.change, "into-now", "a reader is told which kind, in a closed word");
	const { prepared, collected } = await world.run(all("apply"));
	// The decision model calls it the product's, which this mandate does not name: a roadmap's request is of its own kind.
	assert.deepEqual([collected.outcomes, collected.would], [["would-settle"], "apply"]);
	assert.ok(prepared.workspaceReadOnly);
	// The person applies it on the roadmap, and the sweep hears of it: they chose the same.
	const [request] = world.state.proposal.requests;
	world.state.proposal = null;
	world.state.answers = [{ id: roadmapRequestId("api", roadmapAskOf(request)), choice: "apply", by: "person", at: NOW + 5000 }];
	world.clock.at = NOW + 11 * 60_000;
	await world.runtime.tick();
	const after = await world.store.read(id);
	assert.deepEqual([after.person.choice, after.person.agreed, after.person.by], ["apply", true, "person"]);
	const [decision] = await world.store.decisions("api");
	assert.deepEqual([decision.kind, decision.class, decision.choice, decision.label], ["roadmap", "roadmap", "apply", "Move it to Now"], "an earlier decision of this person's, for the next council");
});

test("the mandate alone decides whether the roadmap's requests go to a council, and the floor holds whatever the mandate says", async () => {
	for (const settings of [settingsOf(), settingsOf({ mode: "off", mandate: { classes: ["roadmap"], gates: [] } }), null]) {
		const world = await roadmapWorld({ settings });
		assert.equal(await world.update(), 0);
		assert.equal(world.jobs.size, 0);
	}
	const off = await roadmapWorld();
	off.off = true;
	assert.equal(await off.update(), 0, "its trigger leaves the council out");
	// A drop whose words read as security or money is a person's, though all members agree.
	for (const [name, why] of [["security", "security"], ["money", "money"]]) {
		const world = await roadmapWorld({ requests: [into({ kind: "drop", from: "next", to: "notPlanned" })] });
		await world.update();
		const { collected } = await world.run(outputOf(agreed("apply"), { classed: convention(name) }));
		assert.ok(collected.outcomes.includes("floor") && collected.would === null, `${why}: ${collected.outcomes}`);
	}
	// And without an answer from the decision model nobody can say that it is not, which is no failure of the votes: it has its own word.
	for (const [name, made] of [["its call failed", {}], ["its reason names another item", { requests: [into({ why: "Every open export bug waits for #7." })] }], ["its reason is a link", { requests: [into({ kind: "drop", to: "notPlanned", why: "Solved at https://example.org/cve." })] }]]) {
		const bare = await roadmapWorld(made);
		await bare.update();
		const { collected } = await bare.run(outputOf(agreed("apply"), { classed: null }));
		assert.deepEqual([collected.outcomes, collected.would, collected.costMicros], [["no-class"], null, 50_000], name);
	}
	// So none is started, and nothing is paid, where no class can come: no decision model is named, or this worker can ask none by that name.
	const unnamed = await roadmapWorld({ settings: settingsOf({ decisionModel: undefined, mandate: { classes: ["roadmap"], gates: [] } }) });
	assert.deepEqual([await unnamed.update(), unnamed.jobs.size, (await unnamed.store.list("api")).records.length], [0, 0, 0]);
	const unknown = await roadmapWorld();
	unknown.classifier = null;
	await unknown.update();
	const ran = await unknown.run(all("apply"));
	assert.equal(ran.resolved.result.reason, "council-no-class");
	assert.deepEqual([(await unknown.store.read(unknown.idOf(into()))).outcomes, await unknown.store.day("api")], [["no-class"], { held: 0, spent: 0, councils: 0 }]);
	// The other rules hold unchanged: a split is a split, and too little to go on costs nothing.
	const split = await roadmapWorld();
	await split.update();
	assert.ok((await split.run(outputOf([["apply"], ["keep"], ["apply"], ["keep"]], { classed: convention("scope") }))).collected.outcomes.includes("split"));
	const thin = await roadmapWorld({ decisions: 2 });
	assert.equal(await thin.update(), 1);
	assert.deepEqual([(await thin.store.read(thin.idOf(into()))).outcomes, thin.jobs.size], [["thin-context"], 0]);
});

test("new goals are voted on without an item, and settled for the person by saving them", async () => {
	const world = await roadmapWorld({ requests: [goals()] });
	assert.equal(await world.update(), 1);
	const { collected, prepared } = await world.run(all("keep"));
	assert.deepEqual([collected.outcomes, collected.would, collected.read?.classed], [["would-settle"], "keep", "whole"]);
	assert.ok(prepared.jobDir);
	// Use these goals writes projects.json and leaves the request standing until someone clears it: that is the answer already.
	world.liveProjects[0].roadmap = { mode: "keep", goals: "Ship exports by March." };
	world.clock.at = NOW + 11 * 60_000;
	await world.runtime.tick();
	const after = await world.store.read(world.idOf(goals()));
	assert.deepEqual([after.person.choice, after.person.agreed], ["apply", false], "the council would have kept them: a miss");
});

test("what became of a request is the person's word or nobody's, never a guess", async () => {
	const ask = roadmapAskOf(into());
	const id = roadmapRequestId("api", ask);
	const since = NOW - 60_000;
	const read = async (state, roadmap = { mode: "keep" }) => {
		const store = { proposal: async () => state.proposal ?? null, items: async () => null, answers: async () => state.answers ?? [], log: async () => state.log ?? [] };
		const got = await makeRoadmapRequests({ store, projects: () => [{ id: "api", members: ["github:acme/api"], roadmap }] }).read("api", { id, ask, at: since });
		return councilRoadmapOutcome(got);
	};
	const answer = (over = {}) => [{ id, choice: "keep", by: "person", at: NOW, ...over }];
	const row = (over = {}) => [{ at: new Date(NOW).toISOString(), outcome: "applied", kind: "person-move", ref: REF, from: "next", to: "now", writer: { kind: "person", by: "ops" }, ...over }];
	assert.equal(await read({ proposal: proposal([into()]) }), null, "it waits");
	assert.deepEqual(await read({ answers: answer() }), { person: { choice: "keep", said: "", who: null, at: NOW } });
	assert.deepEqual(await read({ log: row() }), { person: { choice: "apply", said: "", who: null, at: NOW } }, "moved there by hand");
	assert.deepEqual(await read({ log: row({ ref: null, changes: [{ ref: REF, from: "next", to: "now" }] }) }), { person: { choice: "apply", said: "", who: null, at: NOW } }, "with others");
	const nobody = { ended: "withdrawn", at: null };
	assert.deepEqual(await read({}), nobody, "the next update asked it no more, or an older console settled it");
	assert.deepEqual(await read({ answers: answer({ by: "agent" }), log: row() }), nobody, "an agent's answer is no person's");
	assert.deepEqual(await read({ log: row({ writer: { kind: "job" } }) }), nobody, "a job moved it");
	assert.deepEqual(await read({ answers: answer({ at: since - 1 }) }), nobody, "an answer to an earlier asking of it");
	assert.deepEqual(await read({ log: row({ to: "later" }) }), nobody, "moved somewhere else");
	assert.deepEqual(await read({ proposal: proposal([into()]) }, { mode: "off" }), nobody, "the project keeps no roadmap any more");
	await assert.rejects(read({ proposal: { corrupt: true } }), /could not be read/);
	assert.equal(goalsDigest("a"), goalsDigest("a"));
});

test("a request settled, withdrawn or reworded while its council waits or votes is no council's to settle, and one asked again is not bought again", async () => {
	const taken = await roadmapWorld();
	await taken.update();
	taken.state.proposal = null;
	assert.equal((await taken.run(all("apply"))).resolved.result.reason, "council-taken-over");
	const voting = await roadmapWorld();
	await voting.update();
	const { collected } = await voting.run(all("apply"), { during: () => { voting.state.proposal = proposal([into({ why: "Another reason by now." })]); } });
	assert.deepEqual([collected.outcomes, collected.would], [["request-changed"], null]);
	const off = await roadmapWorld();
	await off.update();
	off.off = true;
	assert.equal((await off.run(all("apply"))).resolved.result.reason, "council-trigger-changed");
	assert.deepEqual(off.offAsked.at(-1), { roadmap: "api" });
	// The next update asks it again: one council has looked at it, and no second is paid for.
	const again = await roadmapWorld();
	assert.equal(await again.update(), 1);
	const asks = again.gitCalls.length;
	again.state.proposal = proposal([into()], { jobId: "cron-roadmap-2", at: new Date(NOW).toISOString() });
	assert.equal(await again.update(), 0);
	assert.deepEqual([again.jobs.size, again.gitCalls.length], [1, asks], "and no forge is asked for it");
	assert.equal((await again.run(all("apply"))).collected.would, "apply", "the council that was asked is still about this request");
});

test("a request whose council ended for a reason that is gone is asked once more, and then never again", async () => {
	const second = (world) => councilId({ kind: "roadmap", id: roadmapRequestId("api", roadmapAskOf(into())), generation: 1 });
	/** One world whose first council ended without its votes, and what the next update makes of the same request before and after `gone`. */
	const cases = {
		"too few decisions": { made: { decisions: 2 }, gone: (w) => w.seedDecisions(9), first: ["thin-context"] },
		"no notes": { made: { settings: settingsOf({ notes: undefined, mandate: { classes: ["roadmap"], gates: [] } }) }, gone: (w) => { w.projects[0].council = ROADMAP; }, first: ["thin-context"] },
		"no commit to read files at": { made: {}, before: (w) => { w.gitFails = true; }, gone: (w) => { w.gitFails = false; }, first: ["thin-context"] },
		"neither file in the repository": { made: {}, before: (w) => { w.files = {}; }, vote: true, gone: (w) => { w.files = { "README.md": "# API" }; w.head = `${"d".repeat(40)}\tHEAD\n`; }, first: ["thin-context"] },
		"its reason was written anew while the members voted": { made: {}, vote: true, during: (w) => { w.state.proposal = proposal([into({ why: "Another reason by now." })]); }, gone: () => {}, atOnce: true, first: ["request-changed"] },
		"the council's settings moved while it waited": { made: {}, before: () => {}, moved: (w) => { w.projects[0].council = settingsOf({ mandate: { classes: ["roadmap"], gates: [] } }); }, vote: true, gone: () => {}, atOnce: true, first: ["request-changed"] },
	};
	for (const [name, { made, before = () => {}, during = null, moved = null, vote = false, gone, atOnce = false, first }] of Object.entries(cases)) {
		const world = await roadmapWorld(made);
		before(world);
		assert.equal(await world.update(), 1, name);
		if (moved) moved(world);
		if (vote) await world.run(all("apply"), { during: during === null ? null : () => during(world) });
		assert.deepEqual((await world.store.read(world.idOf(into()))).outcomes, first, name);
		if (!atOnce) assert.equal(await world.update(), 0, `${name}: not while it is still so`);
		await gone(world);
		const jobs = world.jobs.size;
		assert.equal(await world.update(), 1, `${name}: asked again`);
		assert.equal(world.jobs.size, jobs + 1, `${name}: and this one is held`);
		const { collected } = await world.run(all("apply"));
		assert.deepEqual([collected.outcomes, collected.request.generation, collected.id], [["would-settle"], 1, second(world)], name);
		assert.equal(await world.update(), 0, `${name}: never a third`);
	}
	// What the members themselves found too little was paid for, and nothing says what they missed; a split or a failure is an answer too.
	for (const [name, output, word] of [["a member said too little", outputOf([["apply", { enough: false }], ["apply"], ["apply"], ["apply"]], { classed: convention("scope") }), "thin-context"], ["a split", outputOf([["apply"], ["keep"], ["apply"], ["keep"]], { classed: convention("scope") }), "split"]]) {
		const world = await roadmapWorld();
		await world.update();
		assert.ok((await world.run(output)).collected.outcomes.includes(word), name);
		await world.seedDecisions(9);
		assert.equal(await world.update(), 0, name);
	}
});

test("an update asks at most ten, one unreadable forge asks nobody, and a store that does not answer leaves every request where it was", async () => {
	const many = await roadmapWorld({ requests: Array.from({ length: 14 }, (_, i) => into({ ref: `github:acme/api#${20 + i}` })) });
	assert.equal(await many.update(), COUNCIL_ROADMAP_MAX);
	assert.equal(many.gitCalls.filter((c) => c.call[0] === "ls-remote").length, 1, "one repository's newest commit is asked once");
	// The ten that were asked are left out before the next ten are taken, so each update goes on where the last one stopped, and the log says how many are left.
	assert.deepEqual([await many.told(), await many.told()], [{ asked: 4, left: 0 }, { asked: 0, left: 0 }]);
	assert.equal(many.jobs.size, 14);
	assert.deepEqual(many.logs.filter(([event]) => event === "council_roadmap").map(([, fields]) => fields), [{ project: "api", asked: 10, left: 4 }, { project: "api", asked: 4, left: 0 }]);
	const unread = await roadmapWorld();
	unread.gitFails = true;
	assert.equal(await unread.update(), 1);
	assert.deepEqual([(await unread.store.read(unread.idOf(into()))).outcomes, unread.jobs.size], [["thin-context"], 0], "with no commit there are no files to read, so nobody is asked");
	const down = await roadmapWorld();
	down.state.down = true;
	assert.equal(await down.update(), 0);
	assert.ok(down.logs.some(([event]) => event === "council_unavailable"));
	// An item nobody can read is voted on as advice, and settles nothing.
	const blind = await roadmapWorld();
	blind.item = new Error("404");
	await blind.update();
	assert.equal((await blind.run(outputOf(agreed("apply"), { classed: null }))).collected.would, null);
	// Another project's item in this one's roadmap file is not this council's.
	const strange = await roadmapWorld({ requests: [into({ ref: "github:acme/elsewhere#1" })] });
	assert.equal(await strange.update(), 0);
	assert.ok(oneClass);
});
