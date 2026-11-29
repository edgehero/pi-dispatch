import assert from "node:assert/strict";
import { test } from "node:test";
import * as names from "../src/container-names.mjs";
import * as local from "../src/backend-local.mjs";
import * as openshell from "../src/backend-openshell.mjs";

// Operator guidance must name precisely what the runtime created, without loading its implementations in production.
test("runtime adapters re-export the shared naming functions rather than carrying parallel copies (#748)", () => {
	assert.equal(local.jobContainerName, names.jobContainerName);
	assert.equal(local.JOB_NAME_PREFIX, names.JOB_NAME_PREFIX);
	assert.equal(openshell.sandboxNameOf, names.sandboxNameOf);
	assert.equal(openshell.SANDBOX_NAME, names.SANDBOX_NAME);
});

test("queue ids are sanitized before deriving their bounded OpenShell name, and seeded sandbox names remain themselves (#748)", () => {
	assert.equal(names.jobContainerName("repeat:nightly:1790361600000"), "pi-job-repeat_nightly_1790361600000");
	assert.equal(names.jobContainerName("manual:nightly:1790361600000"), "pi-job-manual_nightly_1790361600000");
	for (const id of ["gh-job", "repeat:nightly:1790361600000", "manual:nightly:1790361600000", "hostile/quote'\\\n", "x".repeat(1024)]) {
		const container = names.jobContainerName(id);
		assert.match(container, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
		const sandbox = names.sandboxNameOf(container);
		assert.match(sandbox, names.SANDBOX_NAME);
		assert.equal(sandbox.length, 19);
		assert.equal(names.sandboxNameOf(sandbox), sandbox, "a seeded survivor is already a real sandbox name");
	}
});

// Issue #1136 (`DES-CONCURRENCY-3`): a third namespace, swept only by its own sweep. The job reaper's and the sandbox
// sweep's runtime filters are substring matches re-anchored by name, so neither may ever claim a resident's container
// or network, and the resident sweep may never claim theirs.
test("a resident's names: the prefix, the network, the anchored predicate, and no other namespace matches either way (#1136)", async () => {
	const { isJobNamespace } = local;
	const { SANDBOX_NAME_PREFIX } = await import("../src/sandbox.mjs");
	assert.equal(names.RESIDENT_NAME_PREFIX, "pi-resident-");
	assert.equal(names.residentContainerName("triage"), "pi-resident-triage");
	assert.equal(names.residentNetworkName("triage"), "pi-resident-triage-net");
	assert.equal(names.residentOfContainer("pi-resident-triage"), "triage");
	assert.equal(names.residentOfNetwork("pi-resident-triage-net"), "triage");
	assert.equal(names.residentOfNetwork("pi-resident-a-net-net"), "a-net", "a name ending in -net maps back unambiguously");
	for (const foreign of ["my-pi-resident-notes", "pi-residentx", "pi-resident-", "pi-resident-pi-job-x", "pi-resident-Triage", 7, null]) {
		assert.equal(names.residentOfContainer(foreign), null, String(foreign));
	}
	assert.equal(names.isResidentNamespace("my-pi-resident-notes"), false, "anchored, as isJobNamespace is");
	assert.equal(names.isResidentNamespace(undefined), false);
	// Every legal name: its container and network are in no other namespace, and hold no other prefix even as a substring.
	const legal = ["ab", "triage", "labeler", "a-net", "job", "sandbox", "x".repeat(24), "happi", "api9"];
	for (const name of legal.filter((n) => names.residentNameProblem(n) === null)) {
		for (const runtimeName of [names.residentContainerName(name), names.residentNetworkName(name)]) {
			assert.equal(names.isResidentNamespace(runtimeName), true, runtimeName);
			assert.equal(isJobNamespace(runtimeName), false, runtimeName);
			assert.equal(runtimeName.startsWith(SANDBOX_NAME_PREFIX), false, runtimeName);
			assert.equal(runtimeName.includes(names.JOB_NAME_PREFIX), false, `${runtimeName} holds no pi-job- for the reaper's substring filter`);
			assert.equal(runtimeName.includes(SANDBOX_NAME_PREFIX), false, `${runtimeName} holds no pi-sandbox-`);
			assert.equal(runtimeName.indexOf(names.RESIDENT_NAME_PREFIX, 1), -1, `${runtimeName} holds its own prefix once`);
		}
	}
	// And the reverse: a job's container and network, and a sandbox's, are never residents'.
	for (const other of [names.jobContainerName("repeat:nightly:1"), `${names.jobContainerName("j1")}-net`, `${SANDBOX_NAME_PREFIX}j1`, `${SANDBOX_NAME_PREFIX}j1-net`, names.sandboxNameOf("pi-job-j1")]) {
		assert.equal(names.isResidentNamespace(other), false, other);
		assert.equal(names.residentOfContainer(other), null, other);
	}
});

test("the resident name rule: 2 to 24 of a-z, 0-9 and -, a letter first, no --, and no pi- anywhere (#1136)", () => {
	for (const good of ["ab", "triage", "a1", "label-er", "x".repeat(24)]) assert.equal(names.residentNameProblem(good), null, good);
	const bad = [["a", "2 to 24"], ["x".repeat(25), "2 to 24"], ["1abc", "2 to 24"], ["abc-", "2 to 24"], ["Abc", "2 to 24"], ["a_b", "2 to 24"], ["", "2 to 24"], ["a--b", "two dashes"], ["pi-x", "contain pi-"], ["api-x", "contain pi-"], ["xpi-y", "contain pi-"]];
	for (const [name, why] of bad) assert.ok((names.residentNameProblem(name) ?? "").includes(why), name);
	assert.match(names.residentNameProblem(null), /2 to 24/);
	assert.equal(names.residentNameProblem("happi"), null, "pi without a dash is a name like any other");
});
