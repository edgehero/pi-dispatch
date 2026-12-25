import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { healthDoctorChecks, watchDoctorChecks } from "../src/doctor.mjs";
import { CHECK_ID_RE } from "../src/doctor-results.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const source = (over = {}) => ({ project: "web", maxPerDay: 1000, health: { intervalMinutes: 60, targets: [{ id: "sec", measure: "open-items", repo: "github:acme/web", label: "security", max: 0 }, { id: "cov", measure: "probe", probe: "coverage", min: 85 }] }, ...over });
const rule = (closeAfter = "6h") => ({ on: { type: "watch", id: "web-off", source: "web-health", fingerprint: ["target"] }, run: { mode: "issue", issue: { kind: "github", repo: "acme/web", ...(closeAfter && { closeAfter }) } } });
const projects = [{ id: "web", members: ["github:acme/web"] }];
const ids = (checks, start) => checks.filter((c) => c.id.startsWith(start));

test("doctor lists each source with its targets and probes, and says of each probe whether its path is there", () => {
	const dir = tempDir("pd-health-doctor-");
	const good = join(dir, "coverage");
	writeFileSync(good, "#!/bin/sh\n");
	chmodSync(good, 0o755);
	const ok = healthDoctorChecks({ sources: { "web-health": source(), signed: { verify: "hmac-sha256", secretEnv: "X" } }, rules: [rule()], projects, probes: `coverage:${good}` });
	assert.ok(ok.every((c) => c.ok), JSON.stringify(ok));
	assert.deepEqual(ok.map((c) => c.label), ["Health source web-health: project web, measured every 60 minutes: sec (open-items of github:acme/web, label security, at most 0); cov (probe coverage, at least 85)", `Health probe coverage -> ${good}, named by web-health/cov`]);
	const plain = join(dir, "not-executable");
	writeFileSync(plain, "");
	mkdirSync(join(dir, "folder"));
	for (const path of [join(dir, "gone"), plain, join(dir, "folder")]) {
		const [bad] = ids(healthDoctorChecks({ sources: { "web-health": source() }, rules: [rule()], projects, probes: `coverage:${path}` }), "health.probe-");
		assert.equal(bad.ok, false, path);
		// A failing line is published with the host's results, so the path is only in the setting it names.
		assert.ok(!`${bad.label}${bad.fix}`.includes(dir), bad.label);
	}
	const [undeclared] = ids(healthDoctorChecks({ sources: { "web-health": source() }, rules: [rule()], projects }), "health.probe-");
	assert.deepEqual([undeclared.ok, undeclared.warn], [false, true]);
	const garbled = healthDoctorChecks({ sources: {}, probes: "coverage:/private/place:x,no" });
	assert.deepEqual([garbled.length, garbled[0].ok, garbled[0].warn], [1, false, undefined]);
	assert.doesNotMatch(`${garbled[0].label}${garbled[0].fix}`, /private/);
});

test("doctor warns of a project or a repository that is not there, a source no rule reads and a close shorter than an interval", () => {
	const of = (over) => healthDoctorChecks({ sources: { "web-health": source() }, rules: [rule()], projects, probes: "coverage:/bin/sh", ...over });
	const warned = (checks) => checks.filter((c) => !c.ok).map((c) => { assert.equal(c.warn, true, c.label); assert.ok(c.fix); return c.id.replace(/-[0-9a-f]{16}$/, ""); });
	assert.deepEqual(warned(of({})), []);
	assert.deepEqual(warned(of({ projects: [] })), ["health.project"]);
	assert.deepEqual(warned(of({ projects: [{ id: "web", members: [] }] })), ["health.members"]);
	assert.deepEqual(warned(of({ projects: null })), [], "a projects file that was not read says nothing");
	assert.deepEqual(warned(of({ rules: [] })), ["health.rule"]);
	assert.deepEqual(warned(of({ rules: [rule("30m")] })), ["health.close"]);
	assert.deepEqual(warned(of({ rules: [rule(null)] })), []);
	for (const check of [...of({ projects: [], rules: [] }), ...of({ rules: [rule("30m")] }), ...of({ probes: "x:/gone/x" })]) assert.match(check.id, CHECK_ID_RE);
});

test("a health source is never asked for a secret", () => {
	assert.ok(!JSON.stringify(watchDoctorChecks({ sources: { "web-health": source() }, env: {} })).includes("undefined"));
	assert.deepEqual(watchDoctorChecks({ sources: { "web-health": source() }, env: {} }).filter((c) => !c.ok), []);
});
