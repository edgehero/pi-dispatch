import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTriggersDocument, TRIGGERS_FILE_VERSION, triggersFileVersionFor } from "../src/triggers.mjs";
import { normalizeWatchSources, parseWatchFinding, WATCH_ALERTS_MAX } from "../src/watch-contract.mjs";
import { readVendorAlerts, severityOf } from "../src/watch-formats.mjs";

const NOW = Date.parse("2026-12-25T10:00:00Z");
const source = (more = {}) => normalizeWatchSources({ s: { secretEnv: "S", ...more } }).s;
const AM = { format: "alertmanager", verify: "bearer" };

test("a source declares one format and exactly its check: any other pair refuses the file (#1323)", () => {
	assert.deepEqual(source({ verify: "hmac-sha256" }), { verify: "hmac-sha256", secretEnv: "S", maxBodyBytes: 65536, maxPerDay: 1000 }, "a source of today reads as it did");
	assert.deepEqual(source(AM), { verify: "bearer", secretEnv: "S", format: "alertmanager", maxBodyBytes: 1048576, maxPerDay: 1000 });
	assert.equal(source({ ...AM, severityLabel: "level" }).severityLabel, "level");
	for (const [more, why] of [
		[{ verify: "bearer" }, /requires hmac-sha256/],
		[{ verify: "sentry" }, /requires hmac-sha256/],
		[{ format: "alertmanager", verify: "hmac-sha256" }, /format alertmanager requires verify bearer/],
		[{ format: "alertmanager", verify: "sentry" }, /requires verify bearer/],
		[{ format: "sentry", verify: "bearer" }, /requires verify sentry/],
		[{ format: "grafana", verify: "bearer" }, /format must be finding, alertmanager, sentry/],
		[{ format: ["sentry"], verify: "sentry" }, /format must be/],
		[{ format: "constructor", verify: "bearer" }, /format must be/],
		[{ ...AM, pull: { kind: "file", path: "/x", fields: { a: "b" } } }, /takes no pull/],
		[{ verify: "hmac-sha256", severityLabel: "level" }, /severityLabel is an alertmanager/],
		[{ ...AM, severityLabel: "__proto__" }, /invalid structured field name/],
		[{ verify: "hmac-sha256", maxBodyBytes: 65537 }, /out of bounds/],
		[{ ...AM, maxBodyBytes: 1048577 }, /out of bounds/],
	]) assert.throws(() => source(more), why, JSON.stringify(more));
});

test("a file with a vendor source is stamped, so an older receiver keeps the one it had; a file without keeps its version", () => {
	const doc = (watch) => ({ triggers: [], watchSources: { s: { secretEnv: "S", ...watch } } });
	assert.equal(triggersFileVersionFor(doc({ verify: "hmac-sha256" })), 1);
	assert.equal(triggersFileVersionFor(doc(AM)), 24);
	assert.ok(TRIGGERS_FILE_VERSION >= 24);
	assert.throws(() => parseTriggersDocument(JSON.stringify(doc(AM)), "t.json"), /24/, "an unstamped one is refused, as every such field is");
	assert.equal(parseTriggersDocument(JSON.stringify({ version: 24, ...doc(AM) }), "t.json").watchSources.s.format, "alertmanager");
});

test("every finding a vendor's alert reads as is one the contract takes, whatever its labels hold", () => {
	const labels = Object.fromEntries([["alertname", "A"], ["severity", 5], ["long", "é".repeat(300)], ["nl", "a\nb\u0000c"], ["empty", ""], ["__proto__x", "1"], ["constructor", "x"], ["obj", { a: 1 }], ...Array.from({ length: 60 }, (_, i) => [`l${i}`, "v"])]);
	const read = readVendorAlerts(source(AM), { alerts: [{ status: "firing", labels, annotations: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`n${i}`, "x".repeat(3000)])), startsAt: "2030-01-01T00:00:00Z" }] }, NOW);
	const { finding } = read.findings[0];
	const parsed = parseWatchFinding(finding);
	assert.equal(Object.keys(parsed.fields).length, 32);
	assert.equal(Object.keys(parsed.fields)[0], "alertname");
	assert.equal(parsed.firstSeen, new Date(NOW).toISOString(), "a sender's clock ahead of ours");
	assert.deepEqual([parsed.samples.length, Buffer.byteLength(parsed.samples[0])], [8, 2048]);
	const two = readVendorAlerts(source(AM), { alerts: [{ labels: { long: "é".repeat(300), nl: "a\nb\u0000c" }, startsAt: "2026-12-25T09:00:00Z" }] }, NOW).findings[0].finding;
	assert.deepEqual([Buffer.byteLength(two.fields.long), two.fields.nl], [256, "a b c"]);
});

test("a severity is the vendor's word where it is known, and a warning where it is not", () => {
	assert.deepEqual(["critical", "FATAL", "page", "error", "High", "warn", "info", "none", "p3", "", undefined, 5].map(severityOf), ["critical", "critical", "critical", "error", "error", "warning", "info", "info", "warning", "warning", "warning", "warning"]);
	const read = (more, labels) => readVendorAlerts(source({ ...AM, ...more }), { alerts: [{ labels, startsAt: "x" }] }, NOW).findings[0].finding.severity;
	assert.equal(read({ severityLabel: "level" }, { level: "error", severity: "info" }), "error");
});

test("an alert without a fingerprint is known by its labels in any order, and a body that is not the vendor's reads as null", () => {
	const at = "2026-12-25T09:00:00Z";
	const of = (labels, startsAt = at) => readVendorAlerts(source(AM), { alerts: [{ labels, startsAt }] }, NOW).findings[0].delivery;
	assert.equal(of({ a: "1", b: "2" }), of({ b: "2", a: "1" }));
	assert.notEqual(of({ a: "1" }), of({ a: "2" }));
	assert.notEqual(of({ a: "1" }), of({ a: "1" }, "2026-12-25T09:01:00Z"));
	assert.match(of({ a: "1" }), /^[a-f0-9]{64}$/, "an id the store takes");
	for (const body of [null, [], "x", {}, { alerts: {} }]) assert.equal(readVendorAlerts(source(AM), body, NOW), null);
	assert.equal(readVendorAlerts(source({ verify: "hmac-sha256" }), { alerts: [] }, NOW), null, "a collector's own source is never read as a vendor's");
	assert.equal(WATCH_ALERTS_MAX, 100);
});
