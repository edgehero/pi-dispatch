import { SUBSCRIPTION_ROUTE_PROVIDERS } from "../src/subscription-routes.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { CAPABILITY_GATES, FIELD_SEP, makeImagePreflight, missingCapabilities, normalizeImageId, resolveJobImage, repoDigestsOf } from "../src/image-preflight.mjs";

// No skip guard, deliberately: unlike run-container.mjs this module imports nothing but node:child_process,
// and it decides whether a budget slot is spent. A money gate must not have skippable tests.

/**
 * A fake `docker` that records each argv and exits with the code the plan gives for that subcommand.
 * `plan` is keyed on the first arg ("image" | "info"); a missing key means "not launchable" (error event),
 * which is how a docker binary that is not on PATH behaves.
 */
function fakeSpawn(calls, plan, stdout = "") {
	return (cmd, args, opts) => {
		calls.push({ cmd, args, opts });
		const child = new EventEmitter();
		// The inspect probe captures stdout (it carries the pi-version label); `docker info` deliberately
		// does not, so only wire a stream when the caller asked to pipe one.
		if (opts?.stdio?.[1] === "pipe") {
			const out = new EventEmitter();
			out.setEncoding = () => {};
			child.stdout = out;
			queueMicrotask(() => out.emit("data", stdout));
		}
		const code = plan[args[0]];
		queueMicrotask(() => (code === undefined ? child.emit("error", new Error("ENOENT")) : child.emit("close", code)));
		return child;
	};
}

test("resolveJobImage refuses, as a config error, an image the one image rule refuses, whoever queued it (#471)", () => {
	for (const bad of ["--privileged", " img", "img\u001b"]) {
		assert.throws(() => resolveJobImage({ image: bad }, "pi-job:latest"), (e) => e.piDispatchConfig === true && /the job image must/.test(e.message), JSON.stringify(bad));
	}
	assert.throws(() => resolveJobImage({}, "-x"), (e) => e.piDispatchConfig === true, "the default too");
	assert.equal(resolveJobImage({ image: "ok:1" }, "pi-job:latest"), "ok:1");
	assert.equal(resolveJobImage({}, null), null, "no default and no job image stays nothing, as prepare's unwired stamp needs");
});

test("the image preflight refuses a queued bad image before it spawns anything (#471)", async () => {
	const calls = [];
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: (...a) => (calls.push(a), null) });
	await assert.rejects(() => preflight({ image: "--privileged" }), (e) => e.piDispatchConfig === true);
	assert.equal(calls.length, 0, "no inspect was run with a flag where the image belongs");
});

test("resolveJobImage prefers the job's own image and falls back to the deployment default", () => {
	assert.equal(resolveJobImage({ image: "my-python:1.2.0" }, "pi-job:latest"), "my-python:1.2.0");
	assert.equal(resolveJobImage({}, "pi-job:latest"), "pi-job:latest", "a job that names none runs the deployment default");
	assert.equal(resolveJobImage(undefined, "pi-job:latest"), "pi-job:latest", "and a jobless call still resolves");
});

test("a run on an image its job named is marked, since only this function holds both images to tell", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7\n`) });
	assert.equal((await preflight({ image: "my-python:1.2.0" })).fromJob, true);
	assert.equal(Object.hasOwn(await preflight({ image: "pi-job:latest" }), "fromJob"), false, "a job naming this host's own default ran on this host's own image");
	assert.equal(Object.hasOwn(await preflight({ image: null }), "fromJob"), false, "a job with no image of its own");
	assert.equal(Object.hasOwn(await preflight({}), "fromJob"), false);
});

test("an image that inspects clean is ok, and costs exactly ONE spawn", async () => {
	const calls = [];
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn(calls, { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7\n`) });
	assert.deepEqual(await preflight({}), { ok: true, image: "pi-job:latest", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: [] });
	// The `docker info` disambiguation runs ONLY on the failure path. Every job pays this check, so the
	// happy path must not pay for the diagnosis of a case it is not in. The pi-version label rides this
	// same inspect for the same reason -- a second spawn would have doubled what every job pays.
	assert.equal(calls.length, 1, "the happy path does not probe the daemon a second time");
	assert.deepEqual(calls[0].args, [
		"image",
		"inspect",
		`--format={{.Id}}${FIELD_SEP}{{index .Config.Labels "dev.pi-dispatch.pi-version"}}${FIELD_SEP}{{index .Config.Labels "dev.pi-dispatch.forges"}}${FIELD_SEP}{{index .Config.Labels "dev.pi-dispatch.capabilities"}}${FIELD_SEP}{{json .RepoDigests}}`,
		"pi-job:latest",
	]);
});

test("the same inspect reads the image's registry digests (issue #1193), which a resident's entry can pin; an older line, a malformed one or none read as none", async () => {
	const digest = `ghcr.io/edgehero/pi-job@sha256:${"c".repeat(64)}`;
	const with5 = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}1.8.0${FIELD_SEP}${FIELD_SEP}${FIELD_SEP}${JSON.stringify([digest, "bad", digest])}\n`) });
	assert.deepEqual((await with5({})).repoDigests, [digest]);
	const none = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}1.8.0${FIELD_SEP}${FIELD_SEP}${FIELD_SEP}[]\n`) });
	assert.equal((await none({})).repoDigests, undefined);
	assert.deepEqual(repoDigestsOf("not json"), []);
	assert.deepEqual(repoDigestsOf(JSON.stringify(Array.from({ length: 6 }, (_, i) => `r${i}@sha256:${"d".repeat(64)}`))).length, 4);
});

test("subscription capability uses trusted connection policy rather than a queued flag", async () => {
	for (const supported of [false, true]) {
		const caps = supported ? "subscriptionAuth" : "<no value>";
		const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0 }, `sha256:abc${FIELD_SEP}1.4.0${FIELD_SEP}<no value>${FIELD_SEP}${caps}`) });
		const legacy = await preflight({ subscriptionAuthRequired: true });
		assert.equal(legacy.ok, true, "queued data does not arm a host credential binding");
		const managed = await preflight({ subscriptionAuthRequired: false }, { subscriptionAuthRequired: true });
		assert.equal(supported ? managed.ok : managed.subscriptionAuthUnsupported, supported ? true : "i");
	}
});

test("an image that declares no pi version reports null, which downstream means never resume", async () => {
	// Go's text/template renders a missing map key as the literal "<no value>". An operator-built image
	// (OQ-012) that omits the label must run cold rather than resume into a pi whose tool schemas may have
	// moved -- null is the SAFE answer here, never "assume it matches".
	for (const out of [`sha256:abc${FIELD_SEP}<no value>\n`, `sha256:abc${FIELD_SEP}\n`, "sha256:abc\n", "", "   "]) {
		const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, out) });
		// The digest travels the same short-line rule as the version: a truncated pipe or an older docker
		// yields null on EVERY field rather than a fragment of one.
		const imageDigest = out.trim() === "" ? null : "sha256:abc";
		assert.deepEqual(await preflight({}), { ok: true, image: "i", piVersion: null, imageDigest, capabilities: [] }, `stdout ${JSON.stringify(out)} must not become a version`);
	}
});

test("a missing image with a live daemon is {missing}, disambiguated by docker info", async () => {
	const calls = [];
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn(calls, { image: 1, info: 0 }) });
	assert.deepEqual(await preflight({}), { missing: "pi-job:latest" });
	assert.deepEqual(
		calls.map((c) => c.args[0]),
		["image", "info"],
		"a non-zero inspect is ambiguous, so the daemon is confirmed POSITIVELY rather than by matching docker's stderr",
	);
});

test("a down daemon is {unavailable}, never {missing} -- a transient fault must not become a permanent refusal", async () => {
	// Both probes exit non-zero: an absent image and an unreachable daemon are indistinguishable from the
	// inspect alone, and calling this one `missing` would refuse the job with no retry over a daemon blip.
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 1, info: 1 }) });
	assert.deepEqual(await preflight({}), { unavailable: "pi-job:latest" });
});

test("a docker binary that cannot be launched at all is {unavailable}", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], {}) });
	assert.deepEqual(await preflight({}), { unavailable: "pi-job:latest" }, "no docker is no answer, not a verdict about the image");

	// The synchronous-throw form of the same fault (spawn itself throwing, not emitting `error`).
	const throwing = makeImagePreflight({
		image: "pi-job:latest",
		spawnFn: () => {
			throw new Error("EPERM");
		},
	});
	assert.deepEqual(await throwing({}), { unavailable: "pi-job:latest" });
});

test("the preflight checks the JOB's image, not the deployment default", async () => {
	const calls = [];
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn(calls, { image: 1, info: 0 }) });
	assert.deepEqual(await preflight({ image: "my-python:1.2.0" }), { missing: "my-python:1.2.0" }, "the refusal names the tag the job asked for");
	assert.ok(calls[0].args.includes("my-python:1.2.0"), "and the tag it inspected is the one it will run");
});

test("a job whose forge the image excludes is refused PRE-SPEND, with no container and no budget slot", async () => {
	// `run.image` is optional, so a trigger for a forge whose CLI the default image does not ship would
	// otherwise run there, find no such command, and fail INSIDE a paid container -- on every delivery,
	// looking exactly like a bad agent run rather than a missing tool.
	const calls = [];
	const preflight = makeImagePreflight({
		image: "pi-job:latest",
		spawnFn: fakeSpawn(calls, { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github,gitlab,forgejo\n`),
	});
	const r = await preflight({ kind: "azure" });
	assert.equal(r.forgeUnsupported, "pi-job:latest");
	assert.equal(r.kind, "azure");
	assert.deepEqual(r.declared, ["github", "gitlab", "forgejo"]);
	assert.equal(calls.length, 1, "one inspect, and nothing else -- the refusal costs no second spawn");
});

test("a job whose forge the image DOES declare runs, and the label rides the same single inspect", async () => {
	const calls = [];
	const preflight = makeImagePreflight({
		image: "i",
		spawnFn: fakeSpawn(calls, { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github,gitlab,forgejo\n`),
	});
	for (const kind of ["github", "gitlab", "forgejo"]) {
		assert.deepEqual(await preflight({ kind }), { ok: true, image: "i", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: [] }, kind);
	}
	assert.equal(calls.length, 3, "one spawn per call, still -- the forge list is a second field, not a second probe");
});

test("an image declaring NO forges admits every job -- absent is allowed, not refused", async () => {
	// The polarity is the opposite of what "declare your capabilities" suggests, and deliberately so: every
	// operator-built image predating this label (OQ-012) declares nothing, and refusing those would break
	// working deployments with no warning first. Only a PRESENT list that excludes the forge refuses.
	for (const out of [`sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}<no value>\n`, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}\n`, `sha256:abc${FIELD_SEP}0.80.7\n`, "sha256:abc\n", ""]) {
		const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, out) });
		const r = await preflight({ kind: "azure" });
		assert.equal(r.ok, true, `stdout ${JSON.stringify(out)} must admit, not refuse`);
	}
});

test("a malformed forges label is treated as absent, not as 'serves no forge'", async () => {
	// Refusing every job on an image whose label was merely mistyped would be a worse failure than the one
	// the label exists to prevent.
	const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP} , ,\n`) });
	assert.equal((await preflight({ kind: "github" })).ok, true);
});

test("a local job is never refused on forge grounds -- it has no forge to check", async () => {
	const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github\n`) });
	assert.equal((await preflight({ kind: "local" })).ok, true);
	assert.equal((await preflight({})).ok, true, "and neither is a job whose kind is not set at all");
});

test("the pi version still parses now that a third field follows it", async () => {
	const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github\n`) });
	assert.equal((await preflight({ kind: "github" })).piVersion, "0.80.7");
});

// --- the capabilities label: the stale-image gate for replicas (REQ-REPLICA-RUNS) ---

test("a replica job on an image that declares no capabilities is REFUSED pre-spend", async () => {
	// The OPPOSITE polarity to the forges label directly above, deliberately. `forges` is an EXCLUSION list,
	// so no claim excludes nothing; `capabilities` is an INCLUSION list, so no claim includes nothing. An
	// image built before this feature bakes a HARD_RULES.md whose rule 3 hard-codes `pi/issue-<n>` -- a
	// SYSTEM rule, which the model treats as authoritative over the user prompt naming `-r2`. Both replicas
	// would push to one branch: nothing errors, and you pay twice for one pull request.
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}\n`) });
	assert.deepEqual(await preflight({ kind: "github", replica: 2, replicas: 2 }), { replicaUnsupported: "pi-job:latest", declared: [] });
});

test("an UNFLAGGED job on that same image is ok -- the gate costs a non-replica job nothing", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}\n`) });
	assert.deepEqual(await preflight({ kind: "github" }), { ok: true, image: "pi-job:latest", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: [] });
});

test("a replica job on an image that declares `replicas` runs", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}replicas\n`) });
	assert.deepEqual(await preflight({ kind: "github", replica: 1, replicas: 2 }), { ok: true, image: "pi-job:latest", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: ["replicas"] });
	// A multi-item list parses the same way the forges list does.
	const multi = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP} replicas , something-else \n`) });
	assert.deepEqual(await multi({ kind: "github", replica: 1, replicas: 2 }), { ok: true, image: "pi-job:latest", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: ["replicas", "something-else"] });
});

test("`<no value>`, an empty list and a SHORT line all read as no claim, and all refuse a replica job", async () => {
	// Go's text/template renders a missing map key as the literal "<no value>"; an older docker or a
	// truncated pipe yields a line with fewer fields. Every one of them is "declares nothing", and on this
	// label that means refuse -- the same direction a genuinely unlabelled image goes.
	for (const stdout of [
		`sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}<no value>\n`,
		`sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}  ,  \n`,
		`sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github\n`,
		"sha256:abc\n",
	]) {
		const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, stdout) });
		assert.deepEqual(await preflight({ kind: "github", replica: 2, replicas: 2 }), { replicaUnsupported: "pi-job:latest", declared: [] }, `stdout=${JSON.stringify(stdout)}`);
	}
});

// --- the capabilities label again: the stale-image gate for commands (issue #189) ---

test("a command job on an image that does not declare `commands` is REFUSED pre-spend", async () => {
	// Same inclusion-list polarity as replicas: a runner that predates run.command reads no PI_COMMAND,
	// so the bare `/name args` prompt reaches the model as PROSE -- no handler, an improvised run, and a
	// clean exit 0 the queue records as success.
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}replicas\n`) });
	assert.deepEqual(await preflight({ kind: "local", command: "wf run" }), { commandUnsupported: "pi-job:latest", declared: ["replicas"] });
});

test("a command job on an image declaring `commands` runs", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}replicas,commands\n`) });
	assert.deepEqual(await preflight({ kind: "local", command: "wf run" }), { ok: true, image: "pi-job:latest", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: ["replicas", "commands"] });
});

test("an UNFLAGGED job on a wholly unlabelled image still passes -- the inclusion-list polarity costs it nothing", async () => {
	// The branch is unreachable unless the job actually carries a command, so the pre-label fleet
	// (OQ-012 operator-built images included) keeps running every ordinary job untouched.
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, "sha256:abc\n") });
	assert.deepEqual(await preflight({ kind: "local" }), { ok: true, image: "pi-job:latest", piVersion: null, imageDigest: "sha256:abc", capabilities: [] });
});

test("a command job on an unlabelled image refuses with declared: [] -- no claim includes nothing", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, "sha256:abc\n") });
	assert.deepEqual(await preflight({ kind: "local", command: "wf run" }), { commandUnsupported: "pi-job:latest", declared: [] });
});

// --- the capabilities label again: the stale-image gate for excludeTools (issue #291) ---

test("a job carrying exclusions on an image that does not declare `excludeTools` is REFUSED pre-spend", async () => {
	// The command gate's twin, and the quietest failure of the three: a runner that predates the field
	// reads no PI_EXCLUDE_TOOLS, so a "read-only" trigger's job runs with a working editor and shell and
	// records a clean exit -- a permission quietly not enforced.
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}replicas,commands\n`) });
	assert.deepEqual(await preflight({ kind: "local", excludeTools: ["bash"] }), { excludeToolsUnsupported: "pi-job:latest", declared: ["replicas", "commands"] });
});

test("a job carrying exclusions on an image declaring `excludeTools` runs", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github${FIELD_SEP}replicas,commands,excludeTools\n`) });
	assert.deepEqual(await preflight({ kind: "local", excludeTools: ["bash", "edit"] }), { ok: true, image: "pi-job:latest", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: ["replicas", "commands", "excludeTools"] });
});

test("a job WITHOUT exclusions on an unlabelled image is untouched -- the branch is unreachable for the existing fleet", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, "sha256:abc\n") });
	assert.deepEqual(await preflight({ kind: "local" }), { ok: true, image: "pi-job:latest", piVersion: null, imageDigest: "sha256:abc", capabilities: [] });
});

test("the forge refusal still outranks the replica one -- a job that cannot run at all is the first thing to say", async () => {
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}gitlab${FIELD_SEP}replicas\n`) });
	const r = await preflight({ kind: "github", replica: 2, replicas: 2 });
	assert.equal(r.forgeUnsupported, "pi-job:latest");
	assert.equal(r.replicaUnsupported, undefined);
});

test("the capabilities gate is FORGE-BLIND: a non-github replica is refused and admitted on the same terms (#187)", async () => {
	// Every assertion in this section was written when replicas were github-only, so the gate's
	// forge-blindness was true by construction and untested. It is REQ-REPLICA-RUNS' acceptance clause
	// "the image capability gate refuses per replica set exactly as on GitHub", and until #187 there was no
	// non-github replica for it to be exactly-as-on-github about.
	for (const kind of ["gitlab", "forgejo", "azure"]) {
		const forges = "github,gitlab,forgejo,azure";
		const bare = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}${forges}${FIELD_SEP}\n`) });
		assert.deepEqual(await bare({ kind, replica: 2, replicas: 2 }), { replicaUnsupported: "pi-job:v", declared: [] }, `${kind} replica on an unlabelled image`);
		assert.deepEqual(await bare({ kind }), { ok: true, image: "pi-job:v", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: [] }, `${kind} unflagged pays nothing`);

		const capable = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}${forges}${FIELD_SEP}replicas\n`) });
		assert.deepEqual(await capable({ kind, replica: 1, replicas: 2 }), { ok: true, image: "pi-job:v", piVersion: "0.80.7", imageDigest: "sha256:abc", capabilities: ["replicas"] }, `${kind} replica on a capable image`);
	}
});

test("the FORGE refusal still outranks the replica one on a non-github replica job", async () => {
	// Ordering matters for the message an operator gets: an azure replica on the default image should be
	// told to set run.image, not told to rebuild for replica support. The image-preflight checks forges
	// first, and this pins that it still does once the replica gate can fire on azure at all.
	const preflight = makeImagePreflight({ image: "pi-job:latest", spawnFn: fakeSpawn([], { image: 0, info: 0 }, `sha256:abc${FIELD_SEP}0.80.7${FIELD_SEP}github,gitlab,forgejo${FIELD_SEP}replicas\n`) });
	const r = await preflight({ kind: "azure", replica: 2, replicas: 2 });
	assert.equal(r.forgeUnsupported, "pi-job:latest", "the forge gate answers first");
	assert.equal("replicaUnsupported" in r, false);
});

// --- issue #354: the runtime binary seam, and one spelling of an image id ---------------------------------------------

test("bin names BOTH probes, the inspect and the info that disambiguates it, and defaults to docker (#354)", async () => {
	for (const [seam, want] of [[{ bin: "podman" }, "podman"], [{}, "docker"]]) {
		const calls = [];
		const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn(calls, { image: 125, info: 0 }), ...seam });
		assert.deepEqual(await preflight({}), { missing: "i" });
		assert.deepEqual(calls.map((c) => [c.cmd, c.args[0]]), [[want, "image"], [want, "info"]]);
	}
});

test("Podman's bare-hex image id is published in docker's sha256: spelling, and nothing else is rewritten (#354)", async () => {
	const hex = "a".repeat(64);
	const preflight = makeImagePreflight({ image: "i", bin: "podman", spawnFn: fakeSpawn([], { image: 0 }, `${hex}${FIELD_SEP}0.80.7\n`) });
	assert.equal((await preflight({})).imageDigest, `sha256:${hex}`, "a podman host and a docker host running one image must agree");
	assert.equal(normalizeImageId(`sha256:${hex}`), `sha256:${hex}`, "docker's own form is untouched");
	for (const other of ["a".repeat(63), "a".repeat(65), "A".repeat(64), `sha512:${hex}`, "abc", null]) {
		assert.equal(normalizeImageId(other), other, JSON.stringify(other));
	}
});

// --- the capability gates are ONE table (issues #501, #502) ---

test("CAPABILITY_GATES: the old three in their old order, then modelPolicy (#502), costCap (#501), mcp, forgeMcp, awaitInput (#625), reportProgress (#644), recover (#645), steer (#646), sandboxLayout (#683) and observableRunner (#730), each keyed once, each free for a job without its feature", async () => {
	assert.deepEqual(CAPABILITY_GATES.map((gate) => gate.token), ["replicas", "commands", "excludeTools", "modelPolicy", "costCap", "mcp", "forgeMcp", "awaitInput", "reportProgress", "recover", "steer", "sandboxLayout", "observableRunner", "fork", "approvalGates", "modelFailover", "modelRoles", "watch", "questionGrouping", "answerDraft", "subscriptionAuth", "loadExclusions", "packageCanary", "mergePolicy", "secretFiles", "subscriptionAllowance", "subscriptionRoles", "questions", "modelPoolCheck", "mergeReview", "taskDraft", "resident", "dispatcherWorkflow", "runThinkingLevel", "council", "mcpSignIn", "notePropose", "viewPropose", "mainVerdict", "fixDraft", "partsDraft", "goalsDraft", "planDraft", "stepsDraft", "loginAlone", "commandSource"], "the order the branches had, so a job carrying several is refused for the same one; a new row appends, in the order the features landed");
	for (const key of ["token", "result", "reason", "event"]) {
		assert.equal(new Set(CAPABILITY_GATES.map((gate) => gate[key])).size, CAPABILITY_GATES.length, `${key} is unique per row`);
	}
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	// A job carrying EVERY gated feature, on an image that declares none: the first row refuses.
	const all = { command: "plan", roadmap: { project: "web" }, mainCheck: { head: "a".repeat(40) }, purpose: "merge-review", taskDraft: { parts: true, goals: true, plan: true, steps: true }, fixDraft: {}, modelPoolCheck: {}, council: {}, secretFiles: { DEVICE_KEY: "ref" }, mayMerge: true, packageCanary: { name: "a", version: "1.0.0" }, excludeExtensions: ["pi-lint"], answerDraft: {}, questionGrouping: {}, watch: {}, modelRoles: { editor: "anthropic/claude-x" }, kind: "local", replica: 2, replicas: 2, command: "wf run", excludeTools: ["bash"], models: ["anthropic/claude-x"], maxCostMicros: 2_500_000, mcp: ["docs", "forge"], awaitInput: true, progress: true, proposeNotes: true, proposeViews: true, recover: true, steer: true, fork: {}, gates: ["deploy:staging"], fallbackModels: ["anthropic/claude-x"], maxSubscriptionMicros: 5_000_000, resident: { forge: { profile: "acme-labeler-app", host: "github.com" } }, workflowStep: { dispatcherId: "release-watch", wfId: "a".repeat(32), step: 1, attempt: 0 } };
	const none = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("")) });
	assert.deepEqual(await none(all), { replicaUnsupported: "i", declared: [] });
	// Declare tokens one at a time: each declaration moves the refusal to the next row, then passes.
	// Issue #1409: the `runThinkingLevel` row asks for a trigger's level, which a fork never carries (a fork's own level is
	// the `fork` row's), so the job that reaches it is `all` without its fork and with a level: one object cannot be both.
	const trigger = { ...all, fork: undefined, thinkingLevel: "xhigh" };
	for (let i = 0; i < CAPABILITY_GATES.length; i++) {
		const declared = CAPABILITY_GATES.slice(0, i + 1).flatMap((gate) => [gate.token, ...(gate.also ?? []), ...(gate.alsoFor?.(all) ?? [])]);
		// `copies` and `brokered`, so the venue-armed rows (#683, #730) are reached as every trigger-armed one is.
		const preflight = makeImagePreflight({ image: "i", copies: true, brokered: true, spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
		const next = CAPABILITY_GATES[i + 1];
		const job = next?.token === "runThinkingLevel" ? trigger : all;
		assert.deepEqual(await preflight(job, { subscriptionAuthRequired: true, mcpSignIn: true }), next ? { [next.result]: "i", declared } : { ok: true, image: "i", piVersion: "0.99.1", imageDigest: "sha256:abc", capabilities: declared });
	}
	assert.equal(CAPABILITY_GATES.find((gate) => gate.token === "runThinkingLevel").needed(all), false, "a fork carries no trigger level, so that row asks nothing of it");
	for (const gate of CAPABILITY_GATES) {
		assert.equal(gate.needed({ kind: "github" }), false, `${gate.token}: an unflagged job pays nothing`);
		assert.equal(gate.needed({ kind: "github", models: null }), false, `${gate.token}: a null list is unrestricted, not a feature`);
		assert.equal(gate.needed({ kind: "github", awaitInput: true, resume: true }), gate.token === "awaitInput", `${gate.token}: a resume-mode question needs only awaitInput`);
		assert.match(gate.comment("img", "is absent"), /^Refused: the job image "img" does not declare .* \(`dev\.pi-dispatch\.capabilities` is absent\).* Rebuild the image from a version that has this feature\. Not run\.$/);
	}
});

test("loadExclusions (#800): either field needs it, and so does a tool exclusion a role child could keep, on no other job", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.5.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const row = CAPABILITY_GATES.find((gate) => gate.token === "loadExclusions");
	const roles = { modelRoles: { editor: "anthropic/m" } };
	const declared = ["excludeTools", "modelPolicy", "modelRoles"];
	const older = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	for (const job of [{ excludeExtensions: ["a"] }, { excludeExtensionTools: ["t"] }, { excludeTools: ["bash"], ...roles }, { excludeTools: ["mcp__linear__*"], ...roles }]) {
		assert.equal(row.needed(job), true, JSON.stringify(job));
		assert.deepEqual(await older({ kind: "local", ...job }), { loadExclusionsUnsupported: "i", declared }, JSON.stringify(job));
	}
	for (const job of [{ excludeTools: ["bash"] }, roles, {}]) {
		assert.equal(row.needed(job), false, JSON.stringify(job));
		assert.equal((await older({ kind: "local", ...job })).ok, true, `${JSON.stringify(job)}: no child can start, or none has a tool to keep, so this image runs it as it did`);
	}
	// An image with no role machinery answers the row that names what it lacks, which stands above this one, and not this row's words.
	const noRoles = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("excludeTools,modelPolicy")) });
	assert.deepEqual(await noRoles({ kind: "local", excludeTools: ["bash"], ...roles }), { modelRolesUnsupported: "i", declared: ["excludeTools", "modelPolicy"] });
	assert.equal((await noRoles({ kind: "local", excludeTools: ["bash"] })).ok, true, "and with no map it runs");
	const tokens = CAPABILITY_GATES.map((gate) => gate.token);
	assert.ok(tokens.indexOf("excludeTools") < tokens.indexOf("modelRoles") && tokens.indexOf("modelRoles") < tokens.indexOf("loadExclusions"), "what the two reasons above rest on");
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "loadExclusions"].join(","))) });
	assert.equal((await fresh({ kind: "local", excludeTools: ["bash"], ...roles })).ok, true);
	// One sentence of each job that reaches this row, whichever of its fields it carries: it names no key and no child, since not every such job has either.
	const said = row.comment("img", "is absent");
	assert.ok(said.includes("does not declare support for this job's exclusions") && said.includes("so its runner would not honour them"), said);
	assert.doesNotMatch(said, /role child|run\.exclude/);
});

test("subscriptionRoles (#946): a subscription job with a role map needs it; one without a map, and an API-key job with one, never do", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.6.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const row = CAPABILITY_GATES.find((gate) => gate.token === "subscriptionRoles");
	assert.deepEqual([row.result, row.reason, row.event], ["subscriptionRolesUnsupported", "job-image-subscription-roles-unsupported", "refused_image_subscription_roles_unsupported"]);
	assert.equal(CAPABILITY_GATES.at(-20), row, "last but the questions row (#917), the model pool check row (#1108), the merge review row (#834), the task draft row (#1358), the resident row (#1136), the workflow step row (#789), the trigger thinking level row (#1409), the council row (#1240), the MCP sign-in row (#1264), the proposed notes row (#1317), the proposed view row (#1328), the test of main row (#1581) the drafted fix row (#1314), the proposed parts row (#1668), the goals row (#1674), the row of a goal's tasks (#1707) the row of a request's steps (#1743) and the row of small jobs on a login (#1840), and the command source row (#1848), so a job lacking an older feature is refused for that one as before");
	// An image with every other row's token: only this row can refuse.
	const declared = CAPABILITY_GATES.filter((gate) => gate !== row).map((gate) => gate.token);
	const older = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	const roles = { kind: "github", modelRoles: { checker: "anthropic/claude-x" } };
	assert.equal(row.needed(roles, { subscriptionAuthRequired: true }), true);
	assert.deepEqual(await older(roles, { subscriptionAuthRequired: true }), { subscriptionRolesUnsupported: "i", declared });
	assert.equal((await older(roles, { subscriptionAuthRequired: false })).ok, true, "an API-key job's role child is a pi process on every image");
	assert.equal((await older(roles)).ok, true);
	assert.equal((await older({ kind: "github" }, { subscriptionAuthRequired: true })).ok, true, "a subscription job with no role map starts no child");
	const current = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, row.token].join(","))) });
	assert.equal((await current(roles, { subscriptionAuthRequired: true })).ok, true);
	const said = row.comment("img", "is absent");
	assert.ok(said.includes("does not declare subscription role children") && said.includes("separate pi process, which the subscription refuses"), said);
});

test("reportProgress (#644): a job armed with run.progress needs it; an unarmed one never does", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp", "forgeMcp", "awaitInput"];
	const old = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	assert.deepEqual(await old({ kind: "github", progress: true }), { progressUnsupported: "i", declared });
	for (const job of [{ kind: "github" }, { kind: "github", progress: false }, { kind: "github", progress: "true" }]) {
		assert.equal((await old(job)).ok, true, JSON.stringify(job));
	}
	const row = CAPABILITY_GATES.find((gate) => gate.token === "reportProgress");
	assert.equal(row.reason, "job-image-progress-unsupported");
	assert.equal(row.event, "refused_image_progress_unsupported");
	assert.match(row.comment("img", "is absent"), /run\.progress/);
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "reportProgress"].join(","))) });
	assert.equal((await fresh({ kind: "github", progress: true })).ok, true);
});

test("notePropose (#1317): a job whose live trigger has run.proposeNotes needs it; an unarmed one never does", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp", "forgeMcp", "awaitInput"];
	const old = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	assert.deepEqual(await old({ kind: "github", proposeNotes: true }), { notesUnsupported: "i", declared });
	for (const job of [{ kind: "github" }, { kind: "github", proposeNotes: false }, { kind: "github", proposeNotes: "true" }]) {
		assert.equal((await old(job)).ok, true, JSON.stringify(job));
	}
	const row = CAPABILITY_GATES.find((gate) => gate.token === "notePropose");
	assert.equal(row.reason, "job-image-notes-unsupported");
	assert.equal(row.event, "refused_image_notes_unsupported");
	assert.match(row.comment("img", "is absent"), /run\.proposeNotes/);
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "notePropose"].join(","))) });
	assert.equal((await fresh({ kind: "github", proposeNotes: true })).ok, true);
});

test("recover (#645): a job armed with run.recover needs it; an unarmed one never does", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp", "forgeMcp", "awaitInput", "reportProgress"];
	const old = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	assert.deepEqual(await old({ kind: "github", recover: true }), { recoverUnsupported: "i", declared });
	for (const job of [{ kind: "github" }, { kind: "github", recover: false }, { kind: "github", recover: "true" }]) {
		assert.equal((await old(job)).ok, true, JSON.stringify(job));
	}
	const row = CAPABILITY_GATES.find((gate) => gate.token === "recover");
	assert.equal(row.reason, "job-image-recover-unsupported");
	assert.equal(row.event, "refused_image_recover_unsupported");
	assert.match(row.comment("img", "is absent"), /run\.recover/);
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "recover"].join(","))) });
	assert.equal((await fresh({ kind: "github", recover: true })).ok, true);
});

test("steer (#646): a job armed with run.steer needs it; an unarmed one never does", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp", "forgeMcp", "awaitInput", "reportProgress", "recover"];
	const old = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	assert.deepEqual(await old({ kind: "github", steer: true }), { steerUnsupported: "i", declared });
	assert.deepEqual(await old({ kind: "local", steer: true }), { steerUnsupported: "i", declared }, "a cron or local job armed with it needs it too");
	for (const job of [{ kind: "github" }, { kind: "github", steer: false }, { kind: "github", steer: "true" }]) {
		assert.equal((await old(job)).ok, true, JSON.stringify(job));
	}
	const row = CAPABILITY_GATES.find((gate) => gate.token === "steer");
	assert.equal(row.reason, "job-image-steer-unsupported");
	assert.equal(row.event, "refused_image_steer_unsupported");
	assert.match(row.comment("img", "is absent"), /run\.steer/);
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "steer"].join(","))) });
	assert.equal((await fresh({ kind: "github", steer: true })).ok, true);
});

test("modelPolicy (#502): a job with an effective allowed-model list on an image without the token is refused, an unrestricted one is not", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const old = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("replicas,commands,excludeTools,anyUid")) });
	assert.deepEqual(await old({ kind: "github", models: ["openai/gpt-x"] }), { modelPolicyUnsupported: "i", declared: ["replicas", "commands", "excludeTools", "anyUid"] });
	assert.equal((await old({ kind: "github" })).ok, true, "no list, no gate: the image's age costs an unrestricted job nothing");
	const row = CAPABILITY_GATES.find((gate) => gate.token === "modelPolicy");
	assert.equal(row.reason, "job-image-model-policy-unsupported");
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("modelPolicy")) });
	assert.equal((await fresh({ kind: "github", models: ["openai/gpt-x"] })).ok, true);
});

test("costCap (issue #501): any job carrying a dollar cap, 0 included, needs it; a job with none never does", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const old = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("replicas,commands,excludeTools,anyUid")) });
	// An image built before the cost guard: its runner reads no PI_MAX_COST_MICROS, so a capped job would run
	// UNCAPPED and record a clean exit. Refused pre-spend for every cap, the tightest (0) included.
	for (const maxCostMicros of [0, 1, 2_500_000]) {
		assert.deepEqual(await old({ kind: "github", maxCostMicros }), { costCapUnsupported: "i", declared: ["replicas", "commands", "excludeTools", "anyUid"] }, `cap ${maxCostMicros}`);
	}
	// No cap: the row costs nothing, so a deployment that set no dollar cap runs its old image as before.
	for (const job of [{ kind: "github", maxCostMicros: null }, { kind: "github" }]) {
		assert.equal((await old(job)).ok, true, JSON.stringify(job));
	}
	// The image that declares it runs the capped job.
	const current = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("replicas,commands,excludeTools,anyUid,costCap")) });
	assert.equal((await current({ kind: "github", maxCostMicros: 0 })).ok, true);
	const row = CAPABILITY_GATES.find((gate) => gate.token === "costCap");
	assert.equal(row.reason, "job-image-cost-cap-unsupported");
	assert.equal(row.event, "refused_image_cost_cap_unsupported");
	assert.match(row.comment("img", "is absent"), /per-job dollar cap/);
});

test("forgeMcp (DES-FORGE-MCP): a job whose run.mcp names `forge` needs it beside mcp; a job naming only overlay servers never does", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github,gitlab${FIELD_SEP}${caps}\n`;
	const mcpOnly = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("replicas,commands,excludeTools,anyUid,costCap,modelPolicy,exitAuth,mcp")) });
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp"];
	assert.deepEqual(await mcpOnly({ kind: "github", mcp: ["forge"] }), { forgeMcpUnsupported: "i", declared });
	assert.deepEqual(await mcpOnly({ kind: "gitlab", mcp: ["docs", "forge"] }), { forgeMcpUnsupported: "i", declared });
	assert.equal((await mcpOnly({ kind: "github", mcp: ["docs", "forges"] })).ok, true, "an overlay server's name is not the forge's");
	const row = CAPABILITY_GATES.find((gate) => gate.token === "forgeMcp");
	assert.equal(row.reason, "job-image-forge-mcp-unsupported");
	assert.equal(row.event, "refused_image_forge_mcp_unsupported");
	const fresh = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("mcp,forgeMcp")) });
	assert.equal((await fresh({ kind: "github", mcp: ["forge"] })).ok, true);
	// The mcp row still asks first: an image older than run.mcp is refused for that, not for the forge server.
	const none = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("forgeMcp")) });
	assert.deepEqual(await none({ kind: "github", mcp: ["forge"] }), { mcpUnsupported: "i", declared: ["forgeMcp"] });
});

test("observableRunner (#730): armed by the VENUE, on every job of a brokered one (both OpenShell modes), and never elsewhere", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp", "forgeMcp", "awaitInput", "reportProgress", "recover", "steer", "sandboxLayout", "transcriptStderr", "steerStdin", "bundleEnvFile"];
	// Bind mode is brokered and does not copy: the row is armed there too.
	for (const copies of [true, false]) {
		const brokered = makeImagePreflight({ image: "i", copies, brokered: true, spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
		for (const job of [{ kind: "github" }, { kind: "local" }, { kind: "github", steer: true }]) {
			assert.deepEqual(await brokered(job), { observableRunnerUnsupported: "i", declared }, `${copies} ${JSON.stringify(job)}`);
		}
	}
	const plain = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	assert.equal((await plain({ kind: "github" })).ok, true, "every other venue never reads the token");
	const fresh = makeImagePreflight({ image: "i", copies: true, brokered: true, spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "observableRunner"].join(","))) });
	assert.equal((await fresh({ kind: "github" })).ok, true);
	const row = CAPABILITY_GATES.find((gate) => gate.token === "observableRunner");
	assert.equal(row.reason, "job-image-observable-runner-unsupported");
	assert.equal(row.event, "refused_image_observable_runner_unsupported");
	assert.equal(row.needed({ kind: "github" }), false, "no venue context is an unbrokered venue");
	assert.equal(row.needed({ kind: "github" }, { brokered: "yes" }), false, "only `true` arms it");
	assert.throws(() => makeImagePreflight({ image: "i", brokered: "yes" }), /`brokered` must be a boolean/);
});

test("sandboxLayout (#683): armed by the VENUE, on every job of a copying one, and never on a binding one", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = ["replicas", "commands", "excludeTools", "anyUid", "costCap", "modelPolicy", "exitAuth", "mcp", "forgeMcp", "awaitInput", "reportProgress", "recover", "steer"];
	const copying = makeImagePreflight({ image: "i", copies: true, spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	for (const job of [{ kind: "github" }, { kind: "local" }, { kind: "github", steer: false }]) {
		assert.deepEqual(await copying(job), { sandboxLayoutUnsupported: "i", declared }, JSON.stringify(job));
	}
	// A binding venue (the default, and every venue before #683) never reads the token, whatever the job carries.
	const binding = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
	assert.equal((await binding({ kind: "github" })).ok, true);
	const fresh = makeImagePreflight({ image: "i", copies: true, spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...declared, "sandboxLayout"].join(","))) });
	assert.equal((await fresh({ kind: "github" })).ok, true);
	const row = CAPABILITY_GATES.find((gate) => gate.token === "sandboxLayout");
	assert.equal(row.reason, "job-image-sandbox-layout-unsupported");
	assert.equal(row.event, "refused_image_sandbox_layout_unsupported");
	assert.equal(row.needed({ kind: "github" }), false, "no venue context is a binding venue");
	assert.equal(row.needed({ kind: "github" }, { copies: "yes" }), false, "only `true` arms it");
	// The option is the venue's and a boolean, refused otherwise, so a truthy string cannot arm or disarm the row.
	for (const copies of ["true", 1, null]) assert.throws(() => makeImagePreflight({ image: "i", copies }), TypeError, String(copies));
});

test("mergePolicy: opted-in jobs refuse old images while default jobs remain compatible", async () => {
	for (const kind of ["github", "gitlab", "forgejo", "azure"]) {
		for (const declared of [[], ["mergePolicy"]]) {
			const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0 }, `sha256:abc${FIELD_SEP}1.5.2${FIELD_SEP}${kind}${FIELD_SEP}${declared.join(",")}`) });
			for (const mayMerge of [undefined, false]) assert.equal((await preflight({ kind, mayMerge })).ok, true);
			const result = await preflight({ kind, mayMerge: true });
			if (declared.length) assert.equal(result.ok, true);
			else assert.deepEqual(result, { mergePolicyUnsupported: "i", declared });
		}
	}
});

test("a fresh-mode question (issue #917) needs both questions and exitAuth, refused before spend, and a resume-mode one neither", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.7.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const row = CAPABILITY_GATES.find((gate) => gate.token === "questions");
	assert.deepEqual([...row.also], ["exitAuth"]);
	assert.equal(row.reason, "job-image-questions-unsupported");
	const fresh = { kind: "github", awaitInput: true };
	for (const declared of [["awaitInput"], ["awaitInput", "questions"], ["awaitInput", "exitAuth"]]) {
		const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
		assert.deepEqual(await preflight(fresh), { questionsUnsupported: "i", declared }, declared.join(","));
		assert.equal((await preflight({ ...fresh, resume: true })).ok, true, `${declared.join(",")}: resume mode runs as before`);
	}
	const both = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("awaitInput,questions,exitAuth")) });
	assert.equal((await both(fresh)).ok, true);
	assert.match(row.comment("img", "declares: awaitInput"), /take both `questions` and `exitAuth`/);
});

test("a resident start (issue #1136) needs resident and exitAuth, a writer's also credentialRefresh, refused before its container starts as image-capability; a job never reads the row", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.7.0${FIELD_SEP}github,gitlab,forgejo${FIELD_SEP}${caps}\n`;
	const row = CAPABILITY_GATES.find((gate) => gate.token === "resident");
	assert.deepEqual([row.result, row.reason, row.event], ["residentUnsupported", "image-capability", "refused_image_resident_unsupported"]);
	assert.deepEqual([...row.also], ["exitAuth"]);
	assert.equal(CAPABILITY_GATES.at(-15), row, "last but the workflow step row (#789), the trigger thinking level row (#1409), the council row (#1240), the MCP sign-in row (#1264), the proposed notes row (#1317), the proposed view row (#1328), the test of main row (#1581) the drafted fix row (#1314), the proposed parts row (#1668), the goals row (#1674), the row of a goal's tasks (#1707) the row of a request's steps (#1743) and the row of small jobs on a login (#1840), and the command source row (#1848), which no resident start reads, so a start that also lacks an older feature is refused for that one");
	const keyless = { image: "lab-resident@sha256:abc", command: "serve", resident: { command: "/serve", venue: "local" } };
	const writer = { ...keyless, resident: { ...keyless.resident, forge: { profile: "acme-labeler-app", host: "github.com" } } };
	assert.deepEqual(row.alsoFor(keyless), []);
	assert.deepEqual(row.alsoFor(writer), ["credentialRefresh"]);
	assert.deepEqual(row.alsoFor({ resident: { ...keyless.resident, forge: null } }), [], "an entry whose forge is null holds none");
	// A writer granted file secrets also needs a runner that verifies them before anything loads (#919).
	assert.deepEqual(row.alsoFor({ resident: { ...writer.resident, secretFiles: { DEPLOY_KEY: "op://ci/deploy" } } }), ["credentialRefresh", "secretFiles"]);
	assert.deepEqual(row.alsoFor({ resident: { ...writer.resident, secretFiles: null } }), ["credentialRefresh"]);
	// Issue #1191: the fleet chat's entry needs fleetChat; a model side without console needs nothing more.
	assert.deepEqual(row.alsoFor({ resident: { side: "model", console: true } }), ["fleetChat"]);
	assert.deepEqual(row.alsoFor({ resident: { side: "model" } }), []);
	const base = ["commands", "costCap"];
	for (const declared of [base, [...base, "resident"], [...base, "exitAuth"]]) {
		const preflight = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
		assert.deepEqual(await preflight(keyless), { residentUnsupported: "lab-resident@sha256:abc", declared }, declared.join(","));
	}
	const both = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth"].join(","))) });
	assert.equal((await both(keyless)).ok, true, "a resident that holds no forge credential needs no credential drop");
	assert.deepEqual(await both(writer), { residentUnsupported: "lab-resident@sha256:abc", declared: [...base, "resident", "exitAuth"] }, "a writer's token is renewed only through the drop");
	const all = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "credentialRefresh"].join(","))) });
	assert.equal((await all(writer)).ok, true);
	// A job never carries `resident`, so an image without the token runs every job as before, a command job included.
	const old = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(base.join(","))) });
	for (const job of [{ kind: "github" }, { kind: "local", command: "serve" }, { kind: "github", forge: { profile: "p" } }]) assert.equal((await old(job)).ok, true, JSON.stringify(job));
	assert.match(row.comment("img", "declares: commands"), /takes `resident` and `exitAuth`, `credentialRefresh` for a resident that holds a forge credential \(with `secretFiles` for its file secrets\), `fleetChat` for the Assistant, `desk` for a starter's desk, `residentMessages` for one that declares messages, `residentForgeRead` for one whose worker reads items for it, `notePropose` for one that may propose notes, and `residentSubscription` with `subscriptionLease` and `credentialRefresh` for one on a subscription/);
	// Issue #1218: a model side on a subscription (the worker's own `subscribed`) needs the runner that reads its lease.
	const subscribed = { image: "lab-resident@sha256:abc", resident: { name: "fleet-chat", side: "model", models: ["anthropic/claude-sonnet-5-5"], subscribed: true } };
	const noSub = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "credentialRefresh"].join(","))) });
	assert.deepEqual(await noSub(subscribed), { residentUnsupported: "lab-resident@sha256:abc", declared: [...base, "resident", "exitAuth", "credentialRefresh"] });
	const withSub = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "credentialRefresh", "subscriptionLease", "residentSubscription"].join(","))) });
	assert.equal((await withSub(subscribed)).ok, true);
	// Issue #1193: a starter's desk needs the runner that hosts /desk.
	const deskJob = { image: "lab-resident@sha256:abc", resident: { name: "dev-team-triage", side: "model", command: "/desk triage-board", models: ["anthropic/claude-haiku-5-5"] } };
	const noDesk = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth"].join(","))) });
	assert.deepEqual(await noDesk(deskJob), { residentUnsupported: "lab-resident@sha256:abc", declared: [...base, "resident", "exitAuth"] });
	const withDesk = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "desk"].join(","))) });
	assert.equal((await withDesk(deskJob)).ok, true);
	assert.equal((await noSub({ ...subscribed, resident: { ...subscribed.resident, subscribed: undefined } })).ok, true, "a resident on a key needs none of it");
	// Issue #1266: an entry that declares messages needs the runner that reads PI_RESIDENT_MESSAGES and offers the message
	// tools; an older image is refused before its container starts, image-capability, and one without messages needs none.
	const messagesJob = { image: "lab-resident@sha256:abc", resident: { name: "triage", side: "model", command: "/desk triage-board", models: ["anthropic/claude-haiku-5-5"], pages: { maxFiles: null, maxFileMb: null }, messages: { people: true } } };
	assert.deepEqual(row.alsoFor(messagesJob), ["desk", "residentMessages"]);
	assert.deepEqual(row.alsoFor({ resident: { side: "model", messages: { to: ["labeler"] } } }), ["residentMessages"], "a pair alone needs it too");
	assert.deepEqual(await withDesk(messagesJob), { residentUnsupported: "lab-resident@sha256:abc", declared: [...base, "resident", "exitAuth", "desk"] }, "an image of the release before refuses it");
	const withMessages = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "desk", "residentMessages"].join(","))) });
	assert.equal((await withMessages(messagesJob)).ok, true);
	assert.equal((await withDesk({ ...messagesJob, resident: { ...messagesJob.resident, messages: undefined } })).ok, true, "an entry without messages needs none of it");
	// Issue #1263: an entry whose worker reads items for it needs the runner that reads PI_RESIDENT_FORGE_READ and offers
	// item_text; an image of the release before refuses it, image-capability, before its container starts.
	const readJob = { image: "lab-resident@sha256:abc", resident: { name: "triage", side: "model", command: "/desk triage-board", models: ["anthropic/claude-haiku-5-5"], pages: { maxFiles: null, maxFileMb: null }, reads: { triggers: [], repos: ["github:acme/api"], folders: [] }, forgeRead: true } };
	assert.deepEqual(row.alsoFor(readJob), ["desk", "residentForgeRead"]);
	assert.deepEqual(row.alsoFor({ resident: { ...readJob.resident, messages: { people: true } } }), ["desk", "residentMessages", "residentForgeRead"]);
	assert.deepEqual(await withMessages(readJob), { residentUnsupported: "lab-resident@sha256:abc", declared: [...base, "resident", "exitAuth", "desk", "residentMessages"] }, "an older image is refused");
	const withRead = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "desk", "residentForgeRead"].join(","))) });
	assert.equal((await withRead(readJob)).ok, true);
	assert.equal((await withDesk({ ...readJob, resident: { ...readJob.resident, forgeRead: undefined } })).ok, true, "an entry without forgeRead needs none of it");
	// Issue #1317: one that may propose notes needs the runner that offers a resident note_propose, refused before its container too.
	const notesJob = { ...readJob, resident: { ...readJob.resident, forgeRead: undefined, project: "web", proposeNotes: true } };
	assert.deepEqual(row.alsoFor(notesJob), ["desk", "notePropose"]);
	assert.deepEqual(await withDesk(notesJob), { residentUnsupported: "lab-resident@sha256:abc", declared: [...base, "resident", "exitAuth", "desk"] });
	const withNotes = makeImagePreflight({ image: "pi-job:v", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...base, "resident", "exitAuth", "desk", "notePropose"].join(","))) });
	assert.equal((await withNotes(notesJob)).ok, true);
});

test("issue #789 (#1226's read): a workflow step needs dispatcherWorkflow with watch and exitAuth, refused before spend without any of them", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.8.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const row = CAPABILITY_GATES.find((gate) => gate.token === "dispatcherWorkflow");
	assert.deepEqual([...row.also], ["watch", "exitAuth"]);
	const step = { kind: "local", workflowStep: { dispatcherId: "release-watch", wfId: "a".repeat(32), step: 1, attempt: 0 } };
	for (const declared of [["dispatcherWorkflow"], ["dispatcherWorkflow", "watch"], ["dispatcherWorkflow", "exitAuth"], ["watch", "exitAuth"]]) {
		const preflight = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(declared.join(","))) });
		assert.deepEqual(await preflight(step), { dispatcherWorkflowUnsupported: "i", declared }, declared.join(","));
	}
	const whole = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("dispatcherWorkflow,watch,exitAuth")) });
	assert.equal((await whole(step)).ok, true);
	// Issue #1268: a workflow that may start or propose something needs a runner that reads the file which says so.
	const more = { ...step, workflowStep: { ...step.workflowStep, workflowFile: { version: 2 } } };
	assert.deepEqual(await whole(more), { dispatcherWorkflowUnsupported: "i", declared: ["dispatcherWorkflow", "watch", "exitAuth"] }, "an older image, refused before spend");
	assert.equal((await whole({ ...step, workflowStep: { ...step.workflowStep, workflowFile: { version: 1 } } })).ok, true);
	const newer = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label("dispatcherWorkflow,watch,exitAuth,dispatcherStarts")) });
	assert.equal((await newer(more)).ok, true);
});

test("googleAiUltraAuth (#1397): a job or a resident on a bound Google AI Ultra plan needs it with subscriptionLease and credentialRefresh; a ChatGPT or Claude one asks what it asked before", async () => {
	const { GOOGLE_AI_ULTRA_AUTH_CAPABILITY, subscriptionHeaderTokens } = await import("../src/image-preflight.mjs");
	assert.equal(GOOGLE_AI_ULTRA_AUTH_CAPABILITY, "googleAiUltraAuth");
	assert.deepEqual(subscriptionHeaderTokens(["google-ai-ultra"]), ["googleAiUltraAuth", "subscriptionLease", "credentialRefresh"]);
	assert.deepEqual(subscriptionHeaderTokens(["openai", "anthropic"]), []);
	assert.deepEqual(subscriptionHeaderTokens(["not-a-route"]), [], "a provider with no route adds nothing, and throws nothing");
	assert.deepEqual(subscriptionHeaderTokens(undefined), []);
	const label = (caps) => `sha256:abc${FIELD_SEP}1.9.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const job = { kind: "github", provider: "google-ai-ultra", model: "gemini-4-hydrogen" };
	const facts = { subscriptionAuthRequired: true, subscriptionProviders: ["google-ai-ultra"] };
	// An image from before the plan's job path: every subscription token but the plan's own.
	const before = ["subscriptionAuth", "subscriptionLease", "credentialRefresh", "idleWatch"];
	const older = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(before.join(","))) });
	assert.deepEqual(await older(job, facts), { subscriptionAuthUnsupported: "i", declared: before }, "refused before anything is spent, as the subscription row's own refusal");
	assert.deepEqual(missingCapabilities(job, before, facts), ["googleAiUltraAuth"]);
	for (const lacking of ["subscriptionLease", "credentialRefresh"]) {
		const caps = [...before.filter((token) => token !== lacking), "googleAiUltraAuth"];
		assert.deepEqual(missingCapabilities(job, caps, facts), [lacking], `${lacking} is asked beside it`);
	}
	const current = makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label([...before, "googleAiUltraAuth"].join(","))) });
	assert.equal((await current(job, facts)).ok, true);
	// The facts, not the queued job, arm it: a job naming the plan's model on a host that binds no Google connection
	// (refused later as provider-unconfigured), and a ChatGPT job, ask nothing of it.
	assert.equal((await older(job, { subscriptionAuthRequired: true, subscriptionProviders: ["openai"] })).ok, true);
	assert.equal((await older({ ...job, subscriptionProviders: ["google-ai-ultra"] }, { subscriptionAuthRequired: true })).ok, true, "a queued field is no fact");
	await assert.rejects(older(job, { subscriptionAuthRequired: true, subscriptionProviders: "google-ai-ultra" }), /subscriptionProviders must be a list/);
	// A resident on the plan (its image check's `subscriptionProviders`, start.mjs residentImageJob) asks it in its row.
	const residentRow = CAPABILITY_GATES.find((gate) => gate.token === "resident");
	const resident = (providers) => ({ image: "i", resident: { name: "r", subscribed: true, subscriptionProviders: providers } });
	assert.deepEqual(residentRow.alsoFor(resident(["google-ai-ultra"])), ["residentSubscription", "subscriptionLease", "credentialRefresh", "googleAiUltraAuth"], "each token once");
	assert.deepEqual(residentRow.alsoFor({ resident: { name: "w", forge: { kind: "github" }, subscribed: true, subscriptionProviders: ["openai"] } }), ["credentialRefresh", "residentSubscription", "subscriptionLease"], "a writer on a subscription asks credentialRefresh once too");
	assert.deepEqual(missingCapabilities(resident(["google-ai-ultra"]), ["resident", "exitAuth", "residentSubscription", "subscriptionLease", "credentialRefresh"]), ["googleAiUltraAuth"]);
	assert.deepEqual(missingCapabilities(resident(["openai"]), ["resident", "exitAuth", "residentSubscription", "subscriptionLease", "credentialRefresh"]), []);
	const row = CAPABILITY_GATES.find((gate) => gate.token === "subscriptionAuth");
	const said = row.comment("img", "is absent");
	assert.ok(said.includes("does not declare the subscription authentication this job's connection needs") && said.includes("or carry the connection's token"), said);
	assert.match(residentRow.comment("img", "is absent"), /with `googleAiUltraAuth` on a Google AI Ultra plan/);
});

test("mcpSignIn (#1264): only a job that names a server its host signs in to needs it, with the two capabilities a renewal takes; any other job never reads the row", () => {
	const row = CAPABILITY_GATES.find((gate) => gate.token === "mcpSignIn");
	assert.equal(row.reason, "job-image-mcp-sign-in-unsupported");
	assert.deepEqual([...row.also].sort(), ["credentialRefresh", "idleWatch"]);
	assert.equal(row.needed({ mcp: ["notes"] }, { mcpSignIn: true }), true);
	assert.equal(row.needed({ mcp: ["notes"] }, { mcpSignIn: false }), false);
	assert.equal(row.needed({ mcp: ["notes"] }, {}), false);
});

test("loginAlone (#1840): a job with no pi session needs it on any login, a watch rule's agent and an answer draft on Claude's alone, and nothing else ever does", async () => {
	const row = CAPABILITY_GATES.find((gate) => gate.token === "loginAlone");
	assert.deepEqual([row.token, row.reason, row.event], ["loginAlone", "job-image-login-alone-unsupported", "refused_image_login_alone_unsupported"]);
	const on = (...subscriptionProviders) => ({ subscriptionAuthRequired: true, subscriptionProviders });
	for (const job of [{ questionGrouping: {} }, { modelPoolCheck: {} }, { dispatcherDecision: {} }, { council: {} }, { taskDraft: {} }, { taskDraft: { goals: true } }, { fixDraft: {} }]) {
		for (const provider of SUBSCRIPTION_ROUTE_PROVIDERS) assert.equal(row.needed(job, on(provider)), true, `${JSON.stringify(job)} on ${provider}`);
		assert.equal(row.needed(job, {}), false, "an API key opens nothing, so an older image runs it as before");
	}
	for (const job of [{ watch: {} }, { answerDraft: {} }]) assert.deepEqual(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => [provider, row.needed(job, on(provider))]), [["openai", false], ["anthropic", true], ["google-ai-ultra", false]], "a session opens a login pi carries itself on every image");
	for (const job of [{}, { packages: false }, { packages: false, purpose: "merge-review" }, { modelRoles: {} }]) assert.equal(row.needed(job, on("anthropic")), false, `an ordinary job is handed the package it needs, on any image: ${JSON.stringify(job)}`);
	const label = (caps) => `sha256:abc${FIELD_SEP}1.12.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const caps = ["taskDraft", "goalsDraft", "exitAuth", "subscriptionAuth"];
	const look = { kind: "local", taskDraft: { goals: true } };
	const asked = (list, facts) => makeImagePreflight({ image: "i", spawnFn: fakeSpawn([], { image: 0, info: 0 }, label(list.join(","))) })(look, facts);
	assert.deepEqual(await asked(caps, on("openai")), { loginAloneUnsupported: "i", declared: caps });
	assert.equal((await asked([...caps, "loginAlone"], on("anthropic"))).ok, true);
	assert.equal((await asked(caps)).ok, true, "and the same look on an API key");
});

test("commandSource (#1848): a command that writes a roadmap needs it, and no other command job and no flow does", () => {
	const row = CAPABILITY_GATES.find((gate) => gate.token === "commandSource");
	assert.deepEqual([row.reason, row.event], ["job-image-command-source-unsupported", "refused_image_command_source_unsupported"]);
	assert.deepEqual([{ command: "plan", roadmap: { project: "web" } }, { command: "plan" }, { flow: "keep", roadmap: { project: "web" } }, {}].map((job) => row.needed(job)), [true, false, false, false]);
});
