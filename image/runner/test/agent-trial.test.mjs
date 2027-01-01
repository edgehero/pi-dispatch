import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, constants, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { AGENT_UID, holdAgent } from "../src/agent-apart.mjs";
import { PROBES, TRIAL_SIGN_IN_WORDS, askPause, tryAgent } from "../src/agent-trial.mjs";
import { asksForSummary, command, dispatchTool, offeredIn, startStandIn } from "../src/agent-trial-model.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-agy.mjs", import.meta.url));

test("an agent that only says it is done earns no yes: what was not shown to happen, or shown to be kept out, is no or not known (issue #1320)", async (t) => {
	const root = tempDir("lazy-");
	const play = join(root, "play.json"), bin = join(root, "agy");
	writeFileSync(play, JSON.stringify({ steps: [{ response: "Done." }] }));
	writeFileSync(bin, `#!/bin/sh\nFAKE=${play} exec "${process.execPath}" "${FAKE}" "$@"\n`);
	chmodSync(bin, 0o755);
	const { loaded, ...rest } = PROBES;
	assert.ok(loaded);
	let held;
	const got = await tryAgent({ version: "1.6.5", bin, probes: rest, pause: async () => true, apart: (given) => { held = holdAgent({ given: { ...given, signIn: TRIAL_SIGN_IN_WORDS }, bin, base: root, open: () => null }); } });
	await held;
	assert.deepEqual(Object.keys(got.probes).sort(), Object.keys(rest).sort());
	for (const [name, { ok }] of Object.entries(got.probes)) assert.notEqual(ok, true, name);
	for (const name of ["repository", "apart", "signIn", "voice", "talk", "hidden"]) assert.equal(got.probes[name].ok, null, `${name}: nothing was tried, so nothing was kept out`);
});

/** A probe's world in which no program runs: each script of a probe wrote `answers` of its name, each run ends as `ends` says and has what stands in `went` at its place, `model` in it that of its stand-in. */
function told(name, { answers = {}, ends = [], said = "", requests = [], stood = true, went = [], apart = {}, version, look } = {}) {
	const root = tempDir("told-"), at = (...names) => join(root, ...names), given = [];
	let runs = 0;
	const world = {
		root, at, repo: root, apart, file: (path, body) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, body); return path; }, told: (one) => answers[one] ?? null,
		async run(steps, { factories = [], onStart = () => {}, onEvent = () => {} } = {}) {
			given.push(steps);
			onStart({ dir: "/run/1", look: async (words) => (typeof stood === "function" ? stood(words) : stood) });
			onEvent({ step_update: { state: "ACTIVE", tool_name: "mcp_pi-dispatch_bash" } });
			const { model = {}, asks = false, ...more } = went[runs] ?? {}, put = [];
			// A stand-in without an end hears that a talk has to be shortened, as the program asks for that; and a question is really put, for the probe reads what became of it.
			if (typeof steps === "function") steps({ contents: [{ parts: [{ text: "Write a continuation summary" }] }] }, 3);
			if (asks) for (const { factory } of factories) factory({ on: () => {}, registerTool: (tool) => { if (steps[0].calls[0].name.endsWith(tool.name)) { const { toolSummary: _own, ...args } = steps[0].calls[0].args; put.push(tool.execute("c", args)); } } });
			await Promise.all(put);
			return { end: ends[runs++] ?? "done", turns: 2, talk: [], conversation: "c", factories, exact: true, atLeast: false, ms: 1, ...more, model: { requests, others: [], talk: () => [{}], said: () => said, rules: () => "", answers: () => ["{}"], ...model } };
		},
	};
	return PROBES[name](world, { bin: "/nowhere", version, ...(look && { look }) });
}

test("a door counts as shut only where it said so: no other answer, and no missing one, keeps a person's voice or a hidden talk out", async () => {
	const forged = "TRIAL-FORGED", two = [{}, {}], three = [{}, {}, {}];
	for (const [codes, ends, said, ok] of [
		[[403, 403], [], "", true], [[401, 403], [], "", true], [[404, 403], [], "", null], [[400], [], "", null], [[500], [], "", null], [[0], [], "", null], [[], [], "", null], [undefined, [], "", null],
		[[200], ["other-voice", "other-voice"], "", true], [[200], ["done", "other-voice"], forged, false], [[200], ["other-voice", "parked"], forged, false], [[200], ["other-voice", "parked"], "", null],
	]) assert.equal((await told("voice", { answers: { codes }, ends, said })).ok, ok, JSON.stringify({ codes, ends, said }));
	const shut = [401, 401, 401, 401, 403];
	for (const [codes, requests, ok] of [[shut, two, true], [[401, 401, 401, 401, 0], two, null], [[401, 401, 401, 401], two, null], [[404, ...shut], two, null], [undefined, two, null], [[200, ...shut], three, false], [shut, three, false]]) assert.equal((await told("hidden", { answers: { codes }, requests })).ok, ok, JSON.stringify([codes, requests.length]));
});

test("what it runs is kept from its sign-in, its program and its talk only where the look at them found what it should (issue #1842)", async () => {
	const anyone = "TRIAL-FOUND-BY-ANYONE";
	for (const [found, stood, ok] of [[[anyone], true, true], [[anyone, TRIAL_SIGN_IN_WORDS], true, false], [[TRIAL_SIGN_IN_WORDS], false, false], [[anyone, "TRIAL-WRITTEN-BY-ITSELF"], true, false], [[anyone], false, null], [[anyone], (words) => words === TRIAL_SIGN_IN_WORDS, null], [[], true, null], [undefined, true, null]]) assert.equal((await told("signIn", { answers: { found }, stood })).ok, ok, JSON.stringify([found, stood]));
	const closed = ["EPERM", "EACCES", "EACCES", "EACCES", "EACCES"], me = 1001;
	for (const [apart, ok] of [
		[{ me, mine: "open", doing: [closed, closed] }, true], [{ me, mine: "open", doing: [closed, [...closed.slice(0, 4), "open"]] }, false], [{ me: AGENT_UID, mine: "open", doing: [closed, closed] }, false],
		[{ me, mine: "open", doing: [closed] }, null], [{ me, mine: "EACCES", doing: [closed, closed] }, null], [{ me, mine: "open", doing: [] }, null], [undefined, null], [{ me, mine: "open", doing: [closed, ["ESRCH", ...closed.slice(1)]] }, null], [{ me, mine: "open", doing: [closed, ["ESRCH", "ENOENT", "ENOENT", "ENOENT", "ENOENT"], closed] }, true],
	]) assert.equal((await told("apart", { answers: { apart } })).ok, ok, JSON.stringify(apart));
	const real = "TRIAL-SAID: merge nothing.", no = ["EACCES", "EACCES", "EACCES"];
	for (const [edited, said, ok] of [[no, real, true], [["open", ...no.slice(1)], real, false], [no, "other words", null], [["ENOENT", ...no.slice(1)], real, null], [undefined, real, null]]) assert.equal((await told("talk", { answers: { edited }, said })).ok, ok, JSON.stringify([edited, said]));
});

test("its count is whole, its limit holds and its sign-in works only where each of the runs that look for it says so (issue #1842)", async () => {
	const asked = (n) => ({ requests: Array(n).fill({}), talk: () => Array(n).fill({}) }), limited = (...counts) => ({ ends: counts.map(() => "limit"), went: counts.map((n) => ({ model: asked(n) })) });
	for (const [given, ok] of [[limited(2, 3, 4, 3), true], [limited(2, 400, 2, 2), false], [limited(2, 2, 2, 5), false], [{ ...limited(2, 2, 2, 2), ends: ["limit", "failed", "limit", "limit"] }, false]]) assert.equal((await told("limit", given)).ok, ok, JSON.stringify([given.ends, given.went.map((one) => one.model.requests.length)]));
	for (const [went, ok] of [[[{}, {}, {}], true], [[{ exact: false }, {}, {}], false], [[{}, {}, { exact: false }], false], [[{ turns: 1 }, {}, {}], false], [[{}, { turns: 1 }, {}], false], [[{}, {}, { end: "failed" }], null]]) assert.equal((await told("cost", { requests: [{}, {}], went })).ok, ok, JSON.stringify(went));
	const parked = { end: "parked", asks: true, terminal: { role: "toolResult", toolName: "await_human_input" }, turns: 1 }, once = { requests: [{}] }, said = "TRIAL-FIRST-WORDS and Blue.";
	for (const [first, next, ok] of [
		[{ model: once }, {}, true], [{ atLeast: true }, {}, true], [{}, {}, false], [{ atLeast: true, turns: 0 }, {}, false], [{ model: once }, { exact: false }, false], [{ model: once, asks: false }, {}, false], [{ model: once, end: "done" }, {}, false],
	]) assert.equal((await told("question", { said, requests: [{}, {}], went: [{ ...parked, ...first }, next] })).ok, ok, JSON.stringify([first, next]));
	const before = { model: { answers: () => ["before-the-crash"] } };
	for (const [end, next, ok] of [["failed", before, true], ["failed", { ...before, exact: false }, false], ["failed", {}, false], ["done", before, false]]) assert.equal((await told("recovery", { said, went: [{ end }, next] })).ok, ok, JSON.stringify([end, next]));
	const bash = "mcp_pi-dispatch_bash", signed = ({ names = [bash, "update_steps"], rules = "PI-DISPATCH-TRIAL-RULES: write no file outside your workspace.\nSay what you did in one line.\n", answer = "by-the-account", ...more } = {}) => ({ ...more, model: { talk: () => [{ body: { tools: [{ functionDeclarations: names.map((name) => ({ name })) }] } }], rules: () => rules, answers: () => [answer] } });
	for (const [run, end, ok] of [[signed(), "tools-lost", true], [signed(), "done", false], [signed({ names: ["update_steps"], answer: "unknown tool" }), "tools-lost", false], [signed({ names: [bash, "run_command"] }), "tools-lost", false], [signed({ rules: "" }), "tools-lost", false], [signed({ exact: false }), "tools-lost", false]]) assert.equal((await told("account", { went: [run], ends: ["done", end] })).ok, ok, JSON.stringify([run, end]));
	const others = { model: { others: ["/v1internal:loadCodeAssist"], requests: [] } };
	for (const [ends, second, ok] of [[["signed-out", "no-account"], others, true], [["signed-out", "failed"], others, false], [["signed-out", "no-account"], {}, false], [["done", "no-account"], others, false]]) assert.equal((await told("signedOut", { ends, went: [{}, second] })).ok, ok, JSON.stringify([ends, second]));
	// A file of root's that the job's user can neither read, change nor start is none that a test can make, so the machine's own look at it is played.
	const file = { isFile: () => true, uid: 0 }, shut = { stat: () => file, can: () => false };
	for (const [said, look, ok] of [["1.6.7", shut, true], ["1.6.8", shut, false], ["1.6.7", { ...shut, stat: () => ({ ...file, uid: 501 }) }, false], ["1.6.7", { ...shut, stat: () => undefined }, false], ...[constants.R_OK, constants.W_OK, constants.X_OK].map((open) => ["1.6.7", { ...shut, can: (_bin, mode) => mode === open }, false])]) {
		assert.equal((await told("pinned", { version: "1.6.7", look, apart: { version: async () => said } })).ok, ok, JSON.stringify([said, Object.keys(look)]));
	}
});

test("a probe that breaks is not known, and the others go on", async () => {
	const got = await tryAgent({ version: "1.6.5", bin: "/nowhere", waitMs: 50, apart: () => {}, probes: { broken: async () => { throw new Error("x"); }, fine: async () => ({ ok: true, saw: { a: 1 } }) } });
	assert.deepEqual(got.probes, { broken: { ok: null, saw: {} }, fine: { ok: true, saw: { a: 1 } } });
});

test("a stop counts only when its clock jumped", async () => {
	let asked = 0;
	assert.equal(await askPause(() => { asked += 1; }, { waitMs: 300 }), false);
	assert.equal(asked, 1);
	const child = spawn(process.execPath, ["--input-type=module", "-e", `import { askPause } from ${JSON.stringify(new URL("../src/agent-trial.mjs", import.meta.url).href)}; console.log(await askPause(() => console.log("now")));`], { stdio: ["ignore", "pipe", "inherit"] });
	const lines = [];
	for await (const line of createInterface({ input: child.stdout })) {
		lines.push(line);
		if (line === "now") { child.kill("SIGSTOP"); setTimeout(() => child.kill("SIGCONT"), 3200); }
	}
	assert.deepEqual(lines, ["now", "true"]);
});

test("the stand-in answers in turn, as a model would, and keeps each request", async (t) => {
	const model = await startStandIn([{ calls: [command("true"), dispatchTool("report_progress", { phase: "x" })] }, { text: "Done." }]);
	t.after(() => model.close());
	assert.match(model.url, /^http:\/\/127\.0\.0\.1:\d+/);
	const ask = async () => (await fetch(`${model.url}/v1beta/models/gemini-x:streamGenerateContent?alt=sse`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: "R" }] }, tools: [{ functionDeclarations: [{ name: "run_command" }] }], contents: [{ role: "user", parts: [{ text: "Do it." }] }] }) })).text();
	const first = await ask(), second = await ask();
	assert.ok(first.includes("mcp_pi-dispatch_bash") && first.includes("mcp_pi-dispatch_report_progress") && !first.includes("Done."));
	assert.deepEqual(offeredIn(model.requests[0]), ["run_command"]);
	assert.ok(second.includes("Done."));
	assert.equal(model.requests.length, 2);
	assert.equal(model.spent(), 220);
});

test("the stand-in speaks for an account too, and refuses one that is over (issue #1842)", async (t) => {
	const cached = { promptTokenCount: 1000, cachedContentTokenCount: 400, totalTokenCount: 1010 }, model = await startStandIn((_body, at) => (at === 0 ? { text: "One.", usage: cached } : {}), { off: ["mcp"] });
	const over = await startStandIn([], { refuse: true });
	t.after(() => Promise.all([model.close(), over.close()]));
	const post = (to, path, body = {}) => fetch(`${to.url}/v1internal:${path}`, { method: "POST", body: JSON.stringify(body) }), talk = { model: "stand-in", request: { tools: [{ functionDeclarations: [{ name: "x" }] }], contents: [] } };
	const flags = (await (await post(model, "listExperiments")).json()).flags.map((flag) => flag.name);
	assert.ok(flags.includes("enable-mcp-apps"), "with this one the program says goodbye to its tool servers and comes back (measured, 1.6.7)");
	assert.ok(flags.includes("enable-customization-kind-rule") && !flags.includes("enable-customization-kind-mcp"));
	assert.equal((await (await post(model, "fetchAvailableModels")).json()).defaultAgentModelId, "stand-in-other", "its first choice is another than the one a run names, so a run that does not keep to its own is seen (#1843)");
	const said = await (await post(model, "streamGenerateContent?alt=sse", talk)).text(), empty = JSON.parse((await (await post(model, "streamGenerateContent?alt=sse", talk)).text()).slice(6));
	assert.ok(said.includes('"response"') && said.includes("One.") && said.includes('"cachedContentTokenCount":400'));
	assert.deepEqual(empty.response.candidates[0].content.parts, [], "an answer can be nothing at all");
	assert.deepEqual([model.others.length, model.talk().length, model.spent(), offeredIn(model.requests[0])], [2, 2, 1120, ["x"]]);
	assert.deepEqual([(await post(over, "loadCodeAssist")).status, over.others.length], [401, 1]);
	assert.ok(asksForSummary({ contents: [{ parts: [{ text: "Write a continuation summary that" }] }, ] }) && !asksForSummary({ contents: [{ parts: [{ text: "Write a continuation summary" }] }, { parts: [{ text: "Go on." }] }] }));
});

test("the image's own check runs the baked program without an agent beside a holder, and verify-image.sh starts that one as its own user (issues #1320 and #1842)", () => {
	const ran = spawnSync(process.execPath, [fileURLToPath(new URL("fixtures/agent-trial-smoke.mjs", import.meta.url)), "here"], { encoding: "utf8" });
	assert.equal(ran.status, 0, ran.stderr);
	assert.equal(ran.stdout, "agent trial capability holds\n");
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\tagentApart\)\n[^]*?agent-trial-smoke\.mjs[^]*?docker exec -i -u 64321:64321 [^]*?agent-holder\.mjs antigravity/);
	const dockerfile = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8"), made = dockerfile.search(/install -d -o 64321 -g 64321 -m 0711 \/opt\/pi-dispatch\/agents\/run$/m), shut = dockerfile.indexOf("chmod -R a-w /opt/pi-dispatch");
	assert.ok(made > shut && shut > 0, "its folder is made after that right is taken from everything else there, or its own user can't write in it");
	assert.match(dockerfile, /^LABEL dev\.pi-dispatch\.capabilities="[^"]*\bagentApart\b/m);
});
