import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AUTH_ID_RE } from "../src/auth-store.mjs";
import { capabilityTokens, jobNeeds, loginToken, parseCaps, routeForgeJob, serializeCaps } from "../src/capabilities.mjs";
import { cronForgeRunData } from "../src/schedules.mjs";
import { LOGIN_ID_RE, LOGINS_ASKED, askedLogins, isLoginsNearMiss, loginsAskedOf, parseLogins } from "../src/login-choice.mjs";
import { jobDataVersionFor } from "../src/job-data-version.mjs";
import { parseProjects, projectsVersionFor, storedLogins } from "../src/projects.mjs";
import { validateResidents, residentsBlockVersion } from "../src/residents.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "../src/subscription-routes.mjs";
import { parseTriggers, triggersFileVersionFor } from "../src/triggers.mjs";

// Issue #1605, REQ-WORK-LOGINS: `logins` as three files hold it, what a job carries of it, and where that places the job.

const LOGINS = { openai: "chatgpt-two" };
const LOCAL = { kind: "local", folder: "/work/shop", flow: "fix", task: "do it", provider: "openai", model: "gpt-6.1-sol", maxTurns: 5 };
/** One automation of every way in, with `run` added. */
const kinds = (run) => [
	{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", ...run } },
	{ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix", ...run } },
	{ on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "fix", ...run } },
	{ on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "fix", ...run } },
	{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { ...LOCAL, ...run } },
	{ on: { type: "cron", id: "weekly", pattern: "0 3 * * 1" }, run: { kind: "github", repository: "org/repo", flow: "fix", task: "do it", ...run } },
];
const read = (triggers, version = 24) => parseTriggers(JSON.stringify({ version, triggers }), "triggers.json");
const project = (extra) => JSON.stringify({ version: 5, projects: [{ id: "shop", members: ["github:org/repo"], ...extra }] });

test("every kind of automation keeps its logins, at version 24 and no lower", () => {
	for (const entry of kinds({ logins: LOGINS })) {
		assert.deepEqual({ ...read([entry])[0].run.logins }, LOGINS, entry.on.type);
		assert.equal(triggersFileVersionFor({ triggers: [entry] }), 24);
		assert.throws(() => read([entry], 23), /logins/, entry.on.type);
	}
	for (const [at, entry] of kinds({}).entries()) assert.equal(Object.hasOwn(read([entry], 24)[0].run, "logins"), false, `${at}: none is no field`);
});

test("a choice that is nearly one is refused in every file, since a dropped one has another login pay", () => {
	const bad = [null, [], "chatgpt-two", {}, { openai: "" }, { openai: 7 }, { openai: null }, { openai: "a b" }, { openai: "../x" }, { openrouter: "x" }, { OpenAI: "x" }, { openai: "x".repeat(65) }];
	for (const logins of bad) {
		assert.throws(() => parseLogins(logins, "x", "f"), (error) => error.piDispatchConfig === true, JSON.stringify(logins));
		assert.throws(() => parseProjects(project({ logins }), "projects.json"), JSON.stringify(logins));
		for (const entry of kinds({ logins })) assert.throws(() => read([entry]), JSON.stringify([entry.on.type, logins]));
	}
	for (const key of ["login", "Logins", "LOGINS", "log_ins", "loginsAsked", "login-id"]) {
		assert.equal(isLoginsNearMiss(key), true, key);
		assert.throws(() => parseProjects(project({ [key]: LOGINS }), "projects.json"), /did you mean "logins"/, key);
		for (const entry of kinds({ [key]: LOGINS })) assert.throws(() => read([entry]), /did you mean run\.logins/, `${key} ${entry.on.type}`);
	}
	for (const key of ["logins", "logs", "origins", "name", "account", "provider"]) assert.equal(isLoginsNearMiss(key), false, key);
	assert.throws(() => read([{ on: { type: "label", any: ["pi"], logins: LOGINS }, run: { kind: "github", flow: "fix" } }]), /run\.logins/);
	assert.throws(() => read([{ on: { type: "watch", id: "w", source: "github-issues" }, run: { kind: "github", flow: "fix", logins: LOGINS } }]), "a watch rule takes its project's");
});

test("a project's logins load at version 5, and a writer keeps them and stamps it", () => {
	const [row] = parseProjects(project({ logins: { openai: "b", anthropic: "a" } }), "projects.json");
	assert.deepEqual({ ...row.logins }, { anthropic: "a", openai: "b" });
	assert.equal(projectsVersionFor([row]), 5);
	assert.equal(projectsVersionFor([{ id: "shop", members: [] }]), 1);
	assert.throws(() => parseProjects(project({ logins: LOGINS }).replace('"version":5', '"version":4'), "projects.json"), /"version": 5/);
	assert.deepEqual([storedLogins(row.logins), storedLogins(null), storedLogins({})], [{ anthropic: "a", openai: "b" }, undefined, undefined]);
});

test("a resident's own logins need its models and version 24", () => {
	const block = (more) => ({ triage: { purpose: "Watches.", venue: "local", command: "/watch", image: `r@sha256:${"a".repeat(64)}`, folder: "/work/triage", worker: "mini1", ...more } });
	const models = { models: ["openai/gpt-6.1-sol"], dayHoldUsd: "4" };
	assert.deepEqual({ ...validateResidents(block({ ...models, logins: LOGINS }), "f").triage.logins }, LOGINS);
	assert.equal(Object.hasOwn(validateResidents(block(models), "f").triage, "logins"), false);
	assert.throws(() => validateResidents(block({ logins: LOGINS }), "f"), /logins needs models/);
	assert.throws(() => validateResidents(block({ ...models, logins: {} }), "f"), /names no login/);
	assert.throws(() => validateResidents(block({ ...models, login: LOGINS }), "f"));
	assert.equal(residentsBlockVersion(block({ ...models, logins: LOGINS })), 24);
});

test("the copied id rule is the sign-in store's, and the order is the route table's", () => {
	assert.equal(LOGIN_ID_RE.source, AUTH_ID_RE.source);
	assert.equal(LOGIN_ID_RE.flags, AUTH_ID_RE.flags);
	const all = Object.fromEntries([...SUBSCRIPTION_ROUTE_PROVIDERS].reverse().map((provider) => [provider, "x"]));
	assert.deepEqual(Object.keys(parseLogins(all, "x", "f")), [...SUBSCRIPTION_ROUTE_PROVIDERS]);
});

test("a job carries what its automation named, which an older worker leaves alone, and a value nobody can read is said to be one", () => {
	const [, , , , cron, forge] = read(kinds({ logins: LOGINS }));
	assert.deepEqual(askedLogins(cron.run), { [LOGINS_ASKED]: LOGINS });
	assert.deepEqual(cronForgeRunData(forge.run)?.[LOGINS_ASKED], LOGINS);
	assert.deepEqual(askedLogins({}), {});
	assert.equal(jobDataVersionFor({ kind: "github", loginsAsked: LOGINS }), 28);
	assert.deepEqual([loginsAskedOf({}), loginsAskedOf(null), loginsAskedOf({ loginsAsked: null })], [null, null, null]);
	assert.deepEqual({ ...loginsAskedOf({ loginsAsked: LOGINS }) }, LOGINS);
	for (const bad of ["x", 7, [], {}, { openai: "" }]) assert.equal(loginsAskedOf({ loginsAsked: bad }), undefined, JSON.stringify(bad));
});

test("a job that names a login needs a machine that keeps it, for a provider it may call; any other job needs what it did", () => {
	const asked = { loginsAsked: { openai: "two", anthropic: "one" } };
	assert.deepEqual(jobNeeds({ provider: "openai", model: "m", ...asked }), ["a:openai:two"]);
	assert.deepEqual(jobNeeds({ provider: "openrouter", model: "m", ...asked }), []);
	assert.deepEqual(jobNeeds(asked), ["a:anthropic:one", "a:openai:two"], "no model named: the host's default, of a provider nobody here knows");
	assert.deepEqual(jobNeeds({ modelSelection: { candidates: ["anthropic/x"] }, ...asked }), ["a:anthropic:one"]);
	assert.deepEqual(jobNeeds({ provider: "openai", fallbackModels: ["anthropic/x"], ...asked }), ["a:anthropic:one", "a:openai:two"]);
	assert.deepEqual(jobNeeds({ provider: "openai", auxiliaryModels: ["anthropic/x"], ...asked }), ["a:anthropic:one", "a:openai:two"]);
	for (const none of [undefined, null, {}, [], "two", { openai: "a b" }]) assert.deepEqual(jobNeeds({ provider: "openai", loginsAsked: none }), [], JSON.stringify(none));
	assert.deepEqual([loginToken("openai", "two"), loginToken("openai", "a,b"), loginToken("openai", undefined)], ["a:openai:two", null, null]);
	const caps = serializeCaps(capabilityTokens({ backends: ["local"], logins: [{ provider: "openai", id: "two" }, { provider: "openai", id: "x,s:prod" }] }));
	assert.deepEqual([...parseCaps(caps)].sort(), ["a:openai:two", "b:local"], "an id that would add a token of its own is left out");
	assert.equal(serializeCaps(capabilityTokens({ backends: ["local"], logins: [] })), serializeCaps(capabilityTokens({ backends: ["local"] })), "a host with none publishes what it did");
	const host = (name, logins) => ({ name, routes: "true", staleMs: 1_000, caps: serializeCaps(capabilityTokens({ backends: ["local"], logins })) });
	const hosts = [host("mini2", []), host("mini3", [{ provider: "openai", id: "two" }])];
	assert.equal(routeForgeJob({ hosts, needs: jobNeeds({ provider: "openai", ...asked }), jobId: "j" }), "mini3");
	assert.equal(routeForgeJob({ hosts, needs: jobNeeds({ provider: "openai" }), jobId: "j" }), null);
});

test("the worker's start wires every part, over the same stores as the pickup", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	for (const wired of [/const loginDeps = makeLoginDeps\(\{ redis, host: config\.workerName \?\? null, auth: subscriptions\?\.auth, /, /logins: keptLogins\.look\(\)/, /^\t\t\t\.\.\.loginDeps,$/m, /loginHere: \(\.\.\.args\) => folderLoginHere\(\.\.\.args\)/, /makeFolderLoginHere\(\{ \.\.\.loginDeps, getSettings, /, /finishLoginPin\(redis, job\)/, /keepLoginPin\(redis, job\.id\)/, /projectChoice: \(id\) => /, /loginGroups: \(\) => loginDeps\.loginGroups\(\)/]) assert.match(start, wired);
});

test("nothing that queues or resolves a job reads what it carries as a choice", () => {
	for (const file of ["index.mjs", "processor.mjs", "subscription-runtime.mjs", "effective-job.mjs", "job-logins.mjs"]) assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ""), /loginsAsked/i, file);
	// A child or a run that goes on, where the note it needs is gone, is refused by it, and it is read for nothing else there.
	assert.deepEqual(readFileSync(new URL("../src/login-source.mjs", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "").match(/loginsAskedOf\(.*?null/gi), ["loginsAskedOf(data) !== null", "LoginsAskedOf(data) !== null"]);
});
