import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { normalizeWatchRule, normalizeWatchSources } from "@edgehero/pi-dispatch/watch-contract";
import { watchSigningMessage } from "../src/verify-watch.mjs";
import { makeReceiver } from "../src/receiver.mjs";
import { makeWatchHandler } from "../src/watch.mjs";

// Issue #1323: a watch source that takes Alertmanager's or Sentry's own webhook, each with its one declared check.
const NOW = Date.parse("2026-12-25T10:00:00Z");
const SECRET = "shared-watch-secret";
const alert = (n, more = {}) => ({ status: "firing", labels: { alertname: "HighErrors", severity: "critical", service: `svc-${n}`, __meta: "x" }, annotations: { summary: `errors on svc-${n}`, token: "hunter2-secret" }, startsAt: "2026-12-25T09:50:00Z", endsAt: "0001-01-01T00:00:00Z", fingerprint: `f${n}`, ...more });
const group = (alerts, more = {}) => ({ version: "4", groupKey: "{}", truncatedAlerts: 0, status: "firing", receiver: "pi", alerts, ...more });
const SENTRY = Object.freeze({
	action: "triggered", installation: { uuid: "a" }, actor: { type: "application", id: "sentry", name: "Sentry" },
	data: { triggered_rule: "Checkout errors", event: { event_id: "e4874d664c3540c1a32eab185f12c5ab", issue_id: "1117540176", project: 1, level: "fatal", title: "TimeoutError: slow", culprit: "checkout", environment: "production", datetime: "2026-12-25T09:59:00.677000Z", metadata: { type: "TimeoutError" }, url: "https://sentry.io/api/0/projects/acme/front-end/events/e48/", web_url: "https://sentry.io/organizations/acme/issues/1/", tags: [["browser", "Chrome"], ["bad name", "x"]] } },
});
const SOURCES = normalizeWatchSources({
	alerts: { format: "alertmanager", verify: "bearer", secretEnv: "WATCH_SECRET" },
	errors: { format: "sentry", verify: "sentry", secretEnv: "WATCH_SECRET" },
	own: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" },
});
const rule = (source, fingerprint, more = {}) => ({ index: 0, on: normalizeWatchRule({ type: "watch", id: `on-${source}`, source, fingerprint, window: "1m", cooldown: "1h", maxPerDay: 10, maxFingerprints: 10, ...more }, SOURCES), run: { kind: "local", mode: "investigate" } });
const config = () => ({ watchSources: SOURCES, watchTriggers: [rule("alerts", ["alertname", "service"], { match: { severity: ["critical"] } }), rule("errors", ["project", "error.type"])] });

const bearer = (secret = SECRET) => ({ authorization: `Bearer ${secret}` });
const sentrySigned = (raw, secret = SECRET) => ({ "sentry-hook-resource": "event_alert", "sentry-hook-signature": createHmac("sha256", secret).update(raw).digest("hex"), "request-id": "r1" });
const collectorSigned = (raw) => { const ts = String(NOW / 1000); return { "x-watch-id": "d1", "x-watch-timestamp": ts, "x-watch-signature": `v1=${createHmac("sha256", SECRET).update(watchSigningMessage(ts, "d1", raw)).digest("hex")}` }; };

/** One delivery, over a store that knows a delivery it took before, as the real one does. */
function receiver({ cfg = config(), ingest, uncounted = false } = {}) {
	const seen = new Set(), ingested = [], enqueued = [], logs = [];
	const leftOut = [], verdicts = [];
	const store = { recordVerdict: async (...args) => { verdicts.push(args); }, recordLeftOut: async (...args) => { if (uncounted) throw new Error("down"); leftOut.push(args); }, ingest: async (value) => { ingested.push(value); if (ingest) return ingest(value); const key = `${value.rule.id}:${value.delivery}`; if (seen.has(key)) return { status: "suppressed" }; seen.add(key); return { status: "held", id: `f${seen.size}`, fingerprint: "abc", dueAt: NOW + 1 }; } };
	const handler = makeWatchHandler({ cfg, now: () => NOW, env: { WATCH_SECRET: SECRET }, store, enqueue: async (value) => enqueued.push(value), log: (...args) => logs.push(args) });
	return {
		ingested, enqueued, logs, leftOut, verdicts,
		async send(source, body, headers) {
			const raw = typeof body === "string" ? body : JSON.stringify(body);
			const req = Readable.from([Buffer.from(raw)]);
			req.method = "POST"; req.url = `/watch/${source}`;
			req.headers = { "content-type": "application/json", ...(typeof headers === "function" ? headers(raw) : headers) };
			const res = { headersSent: false, writeHead(status) { this.statusCode = status; this.headersSent = true; }, end(text) { this.body = text; } };
			await handler(req, res);
			return { status: res.statusCode, body: JSON.parse(res.body) };
		},
	};
}

test("each source takes its own check alone: the right one passes, a wrong secret and another source's valid headers are 401 and store nothing", async () => {
	const r = receiver();
	assert.equal((await r.send("alerts", group([alert(1)]), bearer())).status, 202);
	assert.equal((await r.send("errors", SENTRY, sentrySigned)).status, 202);
	const taken = r.ingested.length;
	for (const [source, body, headers, why] of [
		["alerts", group([alert(2)]), bearer("wrong"), "a wrong token"],
		["alerts", group([alert(2)]), {}, "no token"],
		["alerts", group([alert(2)]), { authorization: `Basic ${SECRET}` }, "another scheme"],
		["alerts", group([alert(2)]), sentrySigned, "Sentry's valid signature on a bearer source"],
		["alerts", group([alert(2)]), collectorSigned, "a collector's valid signature on a bearer source"],
		["errors", SENTRY, (raw) => sentrySigned(raw, "wrong"), "a wrong client secret"],
		["errors", SENTRY, () => sentrySigned("other bytes"), "a signature of other bytes"],
		["errors", SENTRY, bearer(), "a valid token on a sentry source"],
		["own", group([alert(2)]), bearer(), "a valid token on a signed source"],
	]) {
		assert.equal((await r.send(source, body, headers)).status, 401, why);
	}
	assert.equal(r.ingested.length, taken, "nothing refused was stored");
	assert.doesNotMatch(JSON.stringify(r.logs), /shared-watch-secret|svc-|hunter2/);
});

test("an Alertmanager group: a finding for each firing alert, its labels and severity, its annotations redacted, and the same alert sent again is not a second one", async () => {
	const r = receiver();
	const got = await r.send("alerts", group([alert(1), alert(2), alert(3, { status: "resolved" }), { status: "firing" }, alert(4, { labels: { alertname: "Quiet", severity: "info", service: "a" } })]), bearer());
	assert.deepEqual(got, { status: 202, body: { status: "held", alerts: { taken: 3, held: 2, suppressed: 0, capped: 0, unmatched: 1, invalid: 1, resolved: 1 } } });
	assert.deepEqual(r.ingested[0].finding.fields, { alertname: "HighErrors", service: "svc-1", severity: "critical" }, "a label no field can be named by is left out");
	assert.deepEqual(r.ingested[0].finding.samples, ["summary: errors on svc-1", "token: [redacted]"]);
	assert.deepEqual([r.ingested[0].finding.firstSeen, r.ingested[0].finding.lastSeen], ["2026-12-25T09:50:00.000Z", "2026-12-25T10:00:00.000Z"]);
	assert.equal(r.enqueued.length, 2);
	// Alertmanager repeats a firing alert each repeat_interval: the same start and fingerprint are the same delivery.
	const again = await r.send("alerts", group([alert(1), alert(2)]), bearer());
	assert.deepEqual([again.body.status, r.enqueued.length], ["suppressed", 2]);
	// It went and came back: another start, another delivery.
	assert.equal((await r.send("alerts", group([alert(1, { startsAt: "2026-12-25T09:58:00Z" })]), bearer())).body.status, "held");
});

test("150 alerts at once: 100 are read, and the rest are answered and logged as capped, with what the sender cut itself", async () => {
	const r = receiver();
	const got = await r.send("alerts", group(Array.from({ length: 150 }, (_, i) => alert(i)), { truncatedAlerts: 7 }), bearer());
	assert.deepEqual([got.status, got.body.alerts.taken, got.body.alerts.capped, r.ingested.length], [202, 100, 57, 100]);
	assert.deepEqual(r.logs.at(-1), ["watch_alerts_left_out", { source: "alerts", over: 57, invalid: 0 }]);
	assert.deepEqual(r.leftOut, [["alerts", 57]], "counted for the Watch page");
	// A count that cannot be kept is a word in the log, never a refused delivery: its alerts were taken.
	const down = receiver({ uncounted: true });
	assert.equal((await down.send("alerts", group(Array.from({ length: 101 }, (_, i) => alert(i))), bearer())).status, 202);
	assert.deepEqual(down.logs.map(([event]) => event).slice(-2), ["watch_left_out_uncounted", "watch_alerts_left_out"]);
});

test("one alert a rule cannot tell apart does not sink the others, and a store that fails is retried by its sender", async () => {
	const r = receiver();
	const got = await r.send("alerts", group([alert(1, { labels: { alertname: "NoService", severity: "critical" } }), alert(2)]), bearer());
	assert.deepEqual([got.status, got.body.alerts.invalid, got.body.alerts.held], [202, 1, 1]);
	const down = receiver({ ingest: async () => { throw new Error("hunter2-secret"); } });
	const refused = await down.send("alerts", group([alert(1)]), bearer());
	assert.deepEqual(refused, { status: 503, body: { error: "watch delivery unavailable" } });
});

test("a Sentry alert: its project, environment, error type and rule as fields, its level as severity, and a replay under a new Request-ID is the same delivery", async () => {
	const r = receiver();
	assert.equal((await r.send("errors", SENTRY, sentrySigned)).body.status, "held");
	assert.deepEqual(r.ingested[0].finding.fields, { project: "front-end", environment: "production", "error.type": "TimeoutError", issue: "1117540176", rule: "Checkout errors" }, "a tag no rule names is not taken: it can be a person, or an address with a key in it");
	assert.equal(r.ingested[0].finding.severity, "critical");
	assert.deepEqual(r.ingested[0].finding.samples, ["TimeoutError: slow", "checkout", "https://sentry.io/organizations/acme/issues/1/"]);
	const replay = await r.send("errors", SENTRY, (raw) => ({ ...sentrySigned(raw), "request-id": "r2" }));
	assert.deepEqual([replay.body.status, r.enqueued.length], ["suppressed", 1]);
	// Everything else Sentry sends is signed too, is no finding, and must not make Sentry switch the webhook off.
	for (const body of [{ action: "created", data: { installation: {} } }, { action: "resolved", data: { issue: {} } }]) assert.deepEqual(await r.send("errors", body, sentrySigned), { status: 202, body: { status: "ignored", alerts: { taken: 0 } } });
	assert.equal(r.enqueued.length, 1);
});

test("what a job reads is what the alert says, without what looks like a secret; a tag a rule names is a field, and a token in one is taken out", async () => {
	const token = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;
	const cfg = { watchSources: SOURCES, watchTriggers: [rule("alerts", ["service"]), rule("errors", ["project", "browser"])] };
	const r = receiver({ cfg });
	await r.send("alerts", group([alert(1, { annotations: { summary: "slow on svc-1", key: SECRET, note: `use ${token}` }, labels: { service: "svc-1", path: token } })]), bearer());
	assert.deepEqual([r.ingested[0].finding.samples, r.ingested[0].finding.fields.service], [["summary: slow on svc-1", "key: [redacted]", "note: use [redacted]"], "svc-1"]);
	const event = { ...SENTRY.data.event, tags: [["browser", "Chrome"], ["user", "email:jane@example.com"], ["url", `https://x.example/?t=${token}`]] };
	await r.send("errors", { ...SENTRY, data: { ...SENTRY.data, event } }, sentrySigned);
	assert.equal(r.ingested[1].finding.fields.browser, "Chrome");
	assert.doesNotMatch(JSON.stringify(r.ingested), /ghp_|jane@|shared-watch-secret/);
});

test("a secret an alert spells out is taken out whole, before the text is cut, and never costs the alert", async () => {
	const cfg = { watchSources: SOURCES, watchTriggers: [rule("alerts", ["service"])] };
	const samples = async (annotations, labels = {}) => { const r = receiver({ cfg }); const got = await r.send("alerts", group([alert(1, { annotations, labels: { service: "svc-1", ...labels } })]), bearer()); assert.deepEqual([got.body.alerts.taken, got.body.alerts.invalid], [1, 0]); return r.ingested[0].finding; };
	const said = await samples({ a: '{"password":"hunter2","ok":1}', b: 'password: "my hunter2 pass" then', c: "Cookie: session=hunter2; other=hunter2", d: "Authorization: Basic aHVudGVyMg==", e: "no secret here" });
	assert.doesNotMatch(JSON.stringify(said), /hunter2|aHVudGVyMg/);
	assert.match(said.samples.join("\n"), /then[\s\S]*e: no secret here/);
	const token = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;
	const long = await samples({ a: `${"x ".repeat(1010)}${token}`, b: "token=a ".repeat(255) });
	assert.doesNotMatch(JSON.stringify(long), /ghp_/, "a token across the end leaves no part");
	assert.ok(long.samples.every((s) => Buffer.byteLength(s) <= 2048));
	assert.deepEqual((await samples({}, { password: "hunter2", zone: "a" })).fields, { service: "svc-1", zone: "a" }, "a label that names a secret is no field");
	const named = receiver({ cfg: { ...cfg, watchTriggers: [rule("alerts", ["service", "secret"])] } });
	await named.send("alerts", group([alert(1, { labels: { service: "s", secret: "web-tls" } })]), bearer());
	assert.equal(named.ingested[0].finding.fields.secret, "web-tls", "a rule that asks for one gets it: here it is a certificate's name");
	// Text a stranger can choose is read in bounded time, on the thread that answers every forge.
	const at = performance.now();
	const r = receiver({ cfg });
	await r.send("alerts", group(Array.from({ length: 60 }, (_, i) => alert(i, { annotations: Object.fromEntries(Array.from({ length: 8 }, (_, n) => [`n${n}`, ["token".repeat(400), "password ".repeat(220), "a-".repeat(1000)][n % 3]])) }))), bearer());
	assert.ok(performance.now() - at < 3000, "480 hostile lines");
});

test("Alertmanager says again what goes on; an alert of Sentry's that comes again is a replay", async () => {
	const r = receiver();
	await r.send("alerts", group([alert(1)]), bearer()); await r.send("errors", SENTRY, sentrySigned);
	assert.deepEqual(r.ingested.map((i) => i.repeats), [true, false]);
	// What was counted before counts no second time, and its source still has a last delivery.
	const known = receiver({ ingest: async (value) => ({ status: "suppressed", id: "f1", fingerprint: "0".repeat(64), ...(value.repeats ? { repeated: true } : { replayed: true }) }) });
	await known.send("alerts", group([alert(1)]), bearer()); await known.send("errors", SENTRY, sentrySigned);
	assert.deepEqual(known.verdicts, [["on-alerts", "alerts", "again"], ["on-errors", "errors", "again"]]);
});

test("a body that is not the vendor's is a 400, and one above a collector's 64 KiB is read for a vendor", async () => {
	const r = receiver();
	for (const body of ["{bad", "[]", JSON.stringify({ alerts: "x" })]) assert.equal((await r.send("alerts", body, bearer())).status, 400, body);
	assert.equal((await r.send("errors", { action: "triggered", data: { event: {} } }, sentrySigned)).status, 400);
	const stack = { ...SENTRY, padding: "x".repeat(200_000) };
	assert.equal((await r.send("errors", stack, sentrySigned)).status, 202);
	assert.equal((await r.send("errors", { ...SENTRY, padding: "x".repeat(1_100_000) }, sentrySigned)).status, 413);
});

test("the receiver itself hands the watch every store function it calls, so what a delivery left out is written (#1323)", async () => {
	const written = [];
	const client = { multi() { const chain = { hincrby: (...args) => { written.push(args); return chain; }, pexpire: () => chain, exec: async () => [] }; return chain; } };
	const handler = makeReceiver({ queue: { client: Promise.resolve(client) }, selfId: 999, cfg: { servesGithub: false, ...config(), watchTriggers: [] }, watchEnv: { WATCH_SECRET: SECRET }, log: () => {}, now: () => NOW });
	const raw = JSON.stringify(group([alert(1)], { truncatedAlerts: 7 }));
	const req = Readable.from([Buffer.from(raw)]);
	Object.assign(req, { method: "POST", url: "/watch/alerts", headers: { "content-type": "application/json", ...bearer() } });
	const res = { headersSent: false, writeHead(status) { this.statusCode = status; this.headersSent = true; }, setHeader() {}, end(text) { this.body = text; this.done?.(); } };
	const done = new Promise((resolve) => { res.done = resolve; });
	await handler(req, res); await done;
	assert.equal(res.statusCode, 202, res.body);
	assert.deepEqual(written, [["watch:left-out:2026-12-25", "alerts", 7]]);
});
