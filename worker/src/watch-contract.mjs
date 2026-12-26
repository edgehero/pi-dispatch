import { createHash } from "node:crypto";
import { isProjectId } from "./project-id.mjs";

/**
 * A watch rule as a finding was admitted under it, which the worker compares again at pickup (`watch-config-changed`): the
 * whole normalized rule but its name (issue #1359), which a receiver of an older release does not know and which a person may
 * give while a finding waits.
 */
export function watchRuleDigest({ name: _name, ...rule }) {
	return createHash("sha256").update(JSON.stringify(rule)).digest("hex");
}

export const WATCH_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const WATCH_SEVERITIES = Object.freeze(["debug", "info", "warning", "error", "critical"]);
const FIELD_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
function fail(message) { const error = new Error(`watch: ${message}`); error.piDispatchConfig = true; throw error; }
function object(value, name) { if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${name} must be an object`); }
function keys(value, allowed, name) { for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${name} has an unknown field`); }
function integer(value, min, max, name) { if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${name} is out of bounds`); return value; }
function id(value, name) { if (typeof value !== "string" || !WATCH_ID_RE.test(value)) fail(`${name} must be a bounded identifier`); return value; }
function field(value) { if (typeof value !== "string" || !FIELD_RE.test(value) || value.split(".").some(x => forbidden.has(x))) fail("invalid structured field name"); return value; }
export function watchDurationMs(value) {
	if (typeof value !== "string" || !/^[1-9][0-9]{0,4}[smhd]$/.test(value)) fail("duration must be a bounded s, m, h or d value");
	const ms = Number(value.slice(0, -1)) * ({ s: 1000, m: 60000, h: 3600000, d: 86400000 })[value.at(-1)];
	if (ms > 30 * 86400000) fail("duration exceeds 30 days");
	return ms;
}
/** How many deliveries a day a source takes where it names no `maxPerDay`, which the Watch page says of it too (issue #1359). */
export const WATCH_SOURCE_MAX_PER_DAY = 1000;
/**
 * What a pushed source sends, and the one check its deliveries pass (issue #1323). The source declares its `format`, that names
 * its check, and a `verify` that is not that check refuses the file: a request can never choose which gate it meets.
 *
 *   finding        this contract's own shape, signed over its bytes, its time and its id (`X-Watch-Signature`);
 *   alertmanager   an Alertmanager or Grafana webhook, with a shared secret in `Authorization: Bearer`, which covers no byte
 *                  of the body and no time, so it is the weakest of the three and docs/watch.md says so;
 *   sentry         a Sentry alert, signed over its bytes with the integration's client secret (`Sentry-Hook-Signature`).
 */
export const WATCH_FORMATS = Object.freeze({ finding: "hmac-sha256", alertmanager: "bearer", sentry: "sentry" });
/** The most alerts one delivery is read for. */
export const WATCH_ALERTS_MAX = 100;
/** The largest body: a finding is small by its own contract, and one vendor delivery holds a group of alerts or a whole stack. */
export const WATCH_BODY_MAX = Object.freeze({ finding: 65536, alertmanager: 1048576, sentry: 1048576 });
export const watchFormatOf = (source) => source?.format ?? "finding";
/** Whether a file's `watchSources` holds a source an older release refuses, which the file's version says (`triggers.mjs`). */
export const namesVendorFormat = (sources) => sources !== null && typeof sources === "object" && !Array.isArray(sources) && Object.values(sources).some((source) => source !== null && typeof source === "object" && ["format", "severityLabel"].some((key) => Object.hasOwn(source, key)));

/**
 * Health targets (issue #1316, `INT-HEALTH-TARGETS`): a source this deployment measures itself, beside the sources that sign
 * what they send. What each measure counts, its limit and how it is read are `health-reads.mjs` and `health-measurer.mjs`; here
 * is only what a file may say.
 */
export const HEALTH_MEASURES = Object.freeze(["ci-red-hours", "open-items", "oldest-open-days", "probe"]);
export const HEALTH_TARGETS_MAX = 16;
export const HEALTH_INTERVAL_MIN = 15;
export const HEALTH_INTERVAL_MAX = 1440;
/** The severity of every finding a health source makes, which a rule's `match.severity` has to hold. */
export const HEALTH_SEVERITY = "warning";
/**
 * The forges whose default branch and labels a target can read. Azure DevOps is refused by name: the state of a pipeline there is
 * read on a pull request, never on a branch's commit, so a red default branch would read as one with no checks or, with one
 * other status on it, as green; and its work items carry tags of the whole Azure project rather than a repository's labels.
 */
export const HEALTH_FORGES = Object.freeze(["github", "gitlab", "forgejo"]);
/** Which of a target's own keys each measure takes, all of them required. */
const HEALTH_KEYS = Object.freeze({ "ci-red-hours": ["repo"], "open-items": ["repo", "label"], "oldest-open-days": ["repo", "label"], probe: ["probe"] });
/** A probe's name: what `PI_HEALTH_PROBES` declares and a target names. It starts with no dash or dot, so it is never a flag or a path. */
export const HEALTH_PROBE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REPO_PART_RE = /^[A-Za-z0-9_.-]+$/;

/** A target's repository as the file writes it, forge first (`github:acme/web`): `{ kind, repo }`, or null for anything else. */
export function healthRepo(value) {
	const m = typeof value === "string" && value.length <= 256 ? /^([a-z]+):(.+)$/.exec(value) : null;
	if (m === null) return null;
	const parts = m[2].split("/");
	if (parts.length < 2 || (m[1] !== "gitlab" && parts.length !== 2) || parts.some((part) => !REPO_PART_RE.test(part) || part === "." || part === "..")) return null;
	return { kind: m[1], repo: m[2] };
}

function normalizeHealthTarget(target, source, seen) {
	object(target, `source ${source} health target`);
	if (typeof target.id !== "string" || !WATCH_ID_RE.test(target.id)) fail(`source ${source}: a health target needs an id of letters, digits, _ and -, at most 64, starting with a letter or digit`);
	const at = `source ${source}, target ${target.id}`;
	if (seen.has(target.id)) fail(`${at}: two targets have this id`);
	seen.add(target.id);
	if (typeof target.measure !== "string" || !HEALTH_MEASURES.includes(target.measure)) fail(`${at}: measure must be one of ${HEALTH_MEASURES.join(", ")}`);
	const own = HEALTH_KEYS[target.measure];
	for (const key of Object.keys(target)) if (!["id", "measure", "max", "min", ...own].includes(key)) fail(`${at}: ${target.measure} takes ${own.join(" and ")} beside its limit, and nothing else`);
	const out = { id: target.id, measure: target.measure };
	if (own.includes("repo")) {
		const repo = healthRepo(target.repo);
		if (repo === null) fail(`${at}: repo must be a repository with its forge, such as github:acme/web`);
		if (repo.kind === "azure") fail(`${at}: ${target.measure} is not measured on Azure DevOps, which shows a pipeline's state on a pull request and not on a branch, and labels a project's work items and not a repository's; use a probe`);
		if (!HEALTH_FORGES.includes(repo.kind)) fail(`${at}: repo must start with one of ${HEALTH_FORGES.join(", ")}`);
		out.repo = `${repo.kind}:${repo.repo}`;
		if (own.includes("label")) {
			const label = target.label;
			// A comma is how each forge's list takes a second label, and GitLab reads two words as "no label" and "any label".
			if (typeof label !== "string" || label.trim() === "" || label !== label.trim() || Buffer.byteLength(label) > 100 || /[\u0000-\u001f\u007f,]/.test(label)) fail(`${at}: label must be one label of at most 100 bytes, with no comma`);
			if (repo.kind === "gitlab" && ["none", "any"].includes(label.toLowerCase())) fail(`${at}: GitLab reads the label ${label} as a word of its own, so it cannot be counted`);
			out.label = label;
		}
	}
	if (own.includes("probe")) {
		if (typeof target.probe !== "string" || !HEALTH_PROBE_RE.test(target.probe)) fail(`${at}: probe must be a name PI_HEALTH_PROBES declares (letters, digits, dot, dash and underscore)`);
		out.probe = target.probe;
	}
	const bounds = ["max", "min"].filter((key) => Object.hasOwn(target, key));
	if (bounds.length !== 1) fail(`${at}: give exactly one of max and min`);
	if (typeof target[bounds[0]] !== "number" || !Number.isFinite(target[bounds[0]])) fail(`${at}: ${bounds[0]} must be a number`);
	out[bounds[0]] = target[bounds[0]];
	return out;
}

/**
 * A health source: the project it speaks for and its targets. It has no secret and no route: nothing signs what this deployment
 * measured itself, so a source that names both is refused, and so are a body limit and a pull.
 */
function normalizeHealthSource(name, source) {
	for (const key of ["verify", "secretEnv", "maxBodyBytes", "pull"]) if (source[key] !== undefined) fail(`source ${name}: ${key} is for a source that sends findings; a health source is measured here and takes none`);
	keys(source, ["project", "maxPerDay", "health"], `source ${name}`);
	if (!isProjectId(source.project)) fail(`source ${name}: a health source needs the id of its project`);
	object(source.health, `source ${name} health`);
	keys(source.health, ["intervalMinutes", "targets"], `source ${name} health`);
	const { intervalMinutes, targets } = source.health;
	if (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < HEALTH_INTERVAL_MIN || intervalMinutes > HEALTH_INTERVAL_MAX) fail(`source ${name}: health.intervalMinutes must be a whole number from ${HEALTH_INTERVAL_MIN} to ${HEALTH_INTERVAL_MAX}`);
	if (!Array.isArray(targets) || targets.length < 1 || targets.length > HEALTH_TARGETS_MAX) fail(`source ${name}: health.targets must hold 1 to ${HEALTH_TARGETS_MAX} targets`);
	const seen = new Set();
	const normalized = targets.map((target) => normalizeHealthTarget(target, name, seen));
	// Every target off at every measurement of a day has to fit, so the default follows the targets where 1000 would not do.
	const aDay = normalized.length * Math.ceil(1440 / intervalMinutes);
	return { project: source.project, maxPerDay: integer(source.maxPerDay ?? Math.max(WATCH_SOURCE_MAX_PER_DAY, aDay), 1, 100000, "source maxPerDay"), health: { intervalMinutes, targets: normalized } };
}

/** Whether a normalized source is one this deployment measures itself: it has no secret, no push and no pull. */
export const isHealthSource = (source) => source?.health !== undefined && source.health !== null;
export function normalizeWatchSources(value = {}) {
	object(value, "watchSources");
	if (Object.keys(value).length > 64) fail("too many sources");
	const sources = {};
	for (const [name, source] of Object.entries(value)) {
		id(name, "source"); object(source, "source");
		if (source.health !== undefined) { sources[name] = normalizeHealthSource(name, source); continue; }
		keys(source, ["verify", "secretEnv", "maxBodyBytes", "project", "maxPerDay", "pull", "format", "severityLabel"], "source");
		const format = watchFormatOf(source);
		if (typeof format !== "string" || !Object.hasOwn(WATCH_FORMATS, format)) fail(`source format must be ${Object.keys(WATCH_FORMATS).join(", ")}`);
		if (source.verify !== WATCH_FORMATS[format]) fail(format === "finding" ? "source requires hmac-sha256" : `a source of format ${format} requires verify ${WATCH_FORMATS[format]}`);
		if (format !== "finding" && source.pull !== undefined) fail(`a source of format ${format} is sent to the receiver, so it takes no pull`);
		if (source.severityLabel !== undefined && format !== "alertmanager") fail("severityLabel is an alertmanager source's");
		if (source.severityLabel !== undefined) field(source.severityLabel);
		if (typeof source.secretEnv !== "string" || !/^[A-Z][A-Z0-9_]{0,127}$/.test(source.secretEnv)) fail("invalid source secretEnv");
		if (source.project !== undefined && !isProjectId(source.project)) fail("invalid source project id");
		sources[name] = { verify: source.verify, secretEnv: source.secretEnv, ...(format !== "finding" && { format }), ...(source.severityLabel !== undefined && { severityLabel: source.severityLabel }), maxBodyBytes: integer(source.maxBodyBytes ?? WATCH_BODY_MAX[format], 1, WATCH_BODY_MAX[format], "maxBodyBytes"), maxPerDay: integer(source.maxPerDay ?? WATCH_SOURCE_MAX_PER_DAY, 1, 100000, "source maxPerDay"), ...(source.project !== undefined ? { project: source.project } : {}), ...(source.pull !== undefined ? { pull: normalizeWatchPullConfig(source.pull) } : {}) };
	}
	return sources;
}
/**
 * The declared watch sources whose signing secret this environment lacks, as `[{ source, secretEnv }]` in declaration
 * order (issue #970). Unset, not a string, empty or only whitespace is missing: a blank secret would verify nothing.
 *
 * ONE predicate for every reader of it. The receiver's triggers loader refuses the whole file on any entry here for
 * `serve` alone (receiver/src/config.mjs, issue #994), so `serve` refuses to start and its live reload keeps the running
 * rules, while `poll` and `watch`, which read no push, take the file; the push handler answers such a source 503;
 * doctor warns with it, and `pi-dispatch triggers check` judges a candidate file with it. Doctor used to test presence
 * with `length > 0` while the loader trimmed, so a secret of spaces passed doctor and refused the receiver. Names only:
 * a value never leaves this function. A health source has no secret to miss (issue #1316).
 */
export function watchSecretsMissing(watchSources, env) {
	const missing = [];
	for (const [source, declared] of Object.entries(watchSources ?? {})) {
		if (isHealthSource(declared)) continue;
		const value = env[declared.secretEnv];
		if (typeof value !== "string" || !value.trim()) missing.push({ source, secretEnv: declared.secretEnv });
	}
	return missing;
}
/**
 * What a rule on a health source has to say for its caps, its cooldown and its issue to be about one target each (issue #1316):
 * the target is the fingerprint, the match names targets the source has, the severity holds the one its findings carry, and as
 * many findings as it asks for can come within its window. Each refused by name: such a rule would load and never do anything.
 */
function refuseHealthRule(on, match, labels, minCount, source) {
	const at = `rule ${on.id}`;
	const { intervalMinutes, targets } = source.health;
	if (on.fingerprint.length !== 1 || on.fingerprint[0] !== "target") fail(`${at}: on a health source the fingerprint is ["target"], so each target has its own caps and its own issue`);
	if (match.severity !== undefined && !match.severity.includes(HEALTH_SEVERITY)) fail(`${at}: a health source's findings have the severity ${HEALTH_SEVERITY}, which match.severity leaves out`);
	for (const [key, values] of Object.entries(labels)) {
		if (key !== "target") fail(`${at}: on a health source match.labels can name target alone`);
		for (const value of values) if (!targets.some((target) => target.id === value)) fail(`${at}: match.labels names the target ${JSON.stringify(value)}, which its source does not have`);
	}
	const most = Math.floor(watchDurationMs(on.window) / (intervalMinutes * 60000)) + 1;
	if (minCount > most) fail(`${at}: minCount ${minCount} is never reached: a target is measured every ${intervalMinutes} minutes, so at most ${most} findings come within ${on.window}`);
}
export function normalizeWatchOn(on, sources) {
	object(on, "on"); keys(on, ["type", "id", "source", "match", "fingerprint", "minCount", "window", "cooldown", "maxPerDay", "maxFingerprints"], "on");
	if (on.type !== "watch") fail("on.type must be watch");
	id(on.id, "trigger id"); id(on.source, "source");
	if (sources && !Object.hasOwn(sources, on.source)) fail("source is not declared");
	if (!Array.isArray(on.fingerprint) || !on.fingerprint.length || on.fingerprint.length > 8 || new Set(on.fingerprint).size !== on.fingerprint.length) fail("fingerprint requires 1 to 8 unique fields");
	on.fingerprint.forEach(field);
	const match = on.match ?? {};
	object(match, "match"); keys(match, ["severity", "labels"], "match");
	// Unique members bound it at WATCH_SEVERITIES.length; a count written as a number would refuse a rule naming every
	// severity once the list grew past it.
	if (match.severity !== undefined && (!Array.isArray(match.severity) || !match.severity.length || new Set(match.severity).size !== match.severity.length || match.severity.some(x => !WATCH_SEVERITIES.includes(x)))) fail("invalid match severity");
	const labels = match.labels ?? {}; object(labels, "match labels");
	if (Object.keys(labels).length > 16) fail("too many match labels");
	for (const [key, values] of Object.entries(labels)) { field(key); if (!Array.isArray(values) || !values.length || values.length > 16 || values.some(x => typeof x !== "string" || Buffer.byteLength(x) > 256)) fail("invalid match label values"); }
	if (watchDurationMs(on.window) > 86400000) fail("digest window exceeds one day"); if (watchDurationMs(on.window) + watchDurationMs(on.cooldown) > 7 * 86400000) fail("digest window plus cooldown exceeds seven-day finding retention");
	if (sources && isHealthSource(sources[on.source])) refuseHealthRule(on, match, labels, integer(on.minCount ?? 1, 1, 1000000, "minCount"), sources[on.source]);
	return { type: "watch", id: on.id, source: on.source, match: structuredClone(match), fingerprint: [...on.fingerprint], minCount: integer(on.minCount ?? 1, 1, 1000000, "minCount"), window: on.window, cooldown: on.cooldown, maxPerDay: integer(on.maxPerDay, 1, 10000, "maxPerDay"), maxFingerprints: integer(on.maxFingerprints ?? 256, 1, 4096, "maxFingerprints") };
}
export function parseWatchFinding(value) {
	object(value, "finding"); keys(value, ["source", "fields", "labels", "severity", "count", "firstSeen", "lastSeen", "samples"], "finding");
	if (value.source !== undefined) id(value.source, "source");
	if (!WATCH_SEVERITIES.includes(value.severity)) fail("invalid severity");
	const fields = value.fields ?? value.labels ?? {}; object(fields, "fields");
	if (Object.keys(fields).length > 32) fail("too many structured fields");
	for (const [key, val] of Object.entries(fields)) { field(key); if (typeof val !== "string" || Buffer.byteLength(val) > 256 || /[\u0000-\u001f]/.test(val)) fail("invalid structured field value"); }
	for (const key of ["firstSeen", "lastSeen"]) if (typeof value[key] !== "string" || value[key].length > 32 || !Number.isFinite(Date.parse(value[key]))) fail("invalid finding time");
	if (Date.parse(value.firstSeen) > Date.parse(value.lastSeen)) fail("finding times are reversed");
	const samples = value.samples ?? [];
	if (!Array.isArray(samples) || samples.length > 8 || samples.some(x => typeof x !== "string" || Buffer.byteLength(x) > 2048)) fail("samples exceed bounds");
	return { ...(value.source !== undefined ? { source: value.source } : {}), fields: { ...fields }, severity: value.severity, count: integer(value.count ?? 1, 1, 1000000, "count"), firstSeen: new Date(value.firstSeen).toISOString(), lastSeen: new Date(value.lastSeen).toISOString(), samples: [...samples] };
}
// A length-delimited JSON tuple prevents separators inside field values aliasing another identity.
// Cardinality still needs a source/rule cap in the atomic store: structured values are attacker data.
export function watchFingerprint(source, on, finding) {
	id(source, "source"); id(on.id, "trigger id");
	const values = on.fingerprint.map(key => { if (!Object.hasOwn(finding.fields, key)) fail("missing fingerprint field"); return [key, finding.fields[key]]; });
	return createHash("sha256").update(JSON.stringify([source, on.id, values])).digest("hex");
}
export function matchesWatchFinding(on, finding) {
	return (!on.match?.severity || on.match.severity.includes(finding.severity)) && Object.entries(on.match?.labels ?? {}).every(([key, values]) => values.includes(finding.fields[key]));
}

export function normalizeWatchRule(on, sources) {
	const rule = normalizeWatchOn(on, sources);
	return { ...rule, windowMs: watchDurationMs(rule.window), cooldownMs: watchDurationMs(rule.cooldown) };
}

export function normalizeWatchPullConfig(value) {
	object(value, "pull");
	const common = ["kind", "fields", "severity", "contains", "intervalSeconds"];
	const kinds = { file: ["path"], journald: ["unit"], loki: ["url", "query", "secretEnv"] };
	// An own key, of a string: a plain index finds `constructor` or `__proto__` on the prototype (a bare TypeError a line
	// later), and ["file"] coerces to "file" and skips the path check below, as ["loki"] skips the HTTPS one.
	const extra = typeof value.kind === "string" && Object.hasOwn(kinds, value.kind) ? kinds[value.kind] : null;
	if (!extra) fail("pull kind must be file, journald or loki");
	keys(value, [...common, ...extra], "pull");
	object(value.fields, "pull fields");
	if (!Object.keys(value.fields).length || Object.keys(value.fields).length > 32) fail("pull requires 1 to 32 reviewed fields");
	for (const [key, val] of Object.entries(value.fields)) { field(key); if (typeof val !== "string" || Buffer.byteLength(val) > 256 || /[\u0000-\u001f]/.test(val)) fail("invalid pull field value"); }
	if (value.severity !== undefined && !WATCH_SEVERITIES.includes(value.severity)) fail("invalid pull severity");
	if (value.contains !== undefined && (typeof value.contains !== "string" || value.contains.length > 256)) fail("invalid pull match");
	if (value.kind === "file" && (typeof value.path !== "string" || !value.path.startsWith("/") || value.path.length > 4096 || /[\u0000-\u001f]/.test(value.path))) fail("pull file path must be absolute");
	if (value.kind === "journald" && (typeof value.unit !== "string" || !/^[A-Za-z0-9_.@-]{1,128}$/.test(value.unit))) fail("invalid pull journal unit");
	if (value.kind === "loki") {
		let url; try { url = new URL(value.url); } catch { fail("invalid pull Loki URL"); }
		if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || typeof value.query !== "string" || !value.query.length || value.query.length > 4096) fail("invalid pull Loki query endpoint");
		if (value.secretEnv !== undefined && (typeof value.secretEnv !== "string" || !/^[A-Z][A-Z0-9_]{0,127}$/.test(value.secretEnv))) fail("invalid pull Loki secretEnv");
	}
	return { ...structuredClone(value), intervalSeconds: integer(value.intervalSeconds ?? 30, 5, 3600, "pull intervalSeconds") };
}
