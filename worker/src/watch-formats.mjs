/**
 * What a vendor's own alert reads as (issue #1323): each alert of a delivery becomes the finding a collector would have
 * sent (`parseWatchFinding`), so matching, fingerprints, windows, cooldowns, caps, redaction and the two modes stay one path.
 *
 * AN ALERT'S TEXT IS DATA. A label, an annotation, a title and a message come from the systems being watched, so they fill the
 * finding's bounded fields and samples and nothing else. A value too long or holding a control character is cut or blanked here
 * rather than refused: a whole group of alerts must not be lost to one long label.
 *
 * WHAT AN ALERT IS KNOWN BY comes from the body, never from a header. Alertmanager sends no delivery id, and Sentry's
 * `Request-ID` is outside what it signs, so whoever holds one signed delivery could send it again under another id. An
 * Alertmanager alert is its fingerprint and its start: the same alert notified again while it fires is the same delivery. A
 * Sentry alert is its event and the rule that fired.
 *
 * Shapes read at their source on 2026-12-25: Alertmanager's `docs/configuration.md` (`<webhook_config>`, version "4"),
 * Grafana's webhook contact point (the same `alerts` list), Sentry's `webhooks.mdx` and `webhooks/issue-alerts.mdx`.
 */
import { createHash } from "node:crypto";
import { WATCH_ALERTS_MAX, WATCH_SEVERITIES } from "./watch-contract.mjs";

const FIELD_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const RESERVED = new Set(["__proto__", "prototype", "constructor"]);
const FIELDS_MAX = 32;
export const VALUE_BYTES = 256;
const SAMPLES_MAX = 8;
export const SAMPLE_BYTES = 2048;
/** The words the two vendors and their users write for a severity, as the five a finding has. */
const SEVERITY_WORDS = Object.freeze({
	fatal: "critical", page: "critical", emergency: "critical", high: "error", err: "error", major: "error",
	warn: "warning", medium: "warning", minor: "warning", low: "info", notice: "info", none: "info", informational: "info", sample: "info",
});

/** A label whose name says its value is one: kept only where a rule names it (`secret` may be a certificate's name). */
const SECRET_NAME_RE = /(?:password|passwd|token|secret|api[-_]?key|credential)/i;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const digest = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const usableName = (name) => FIELD_RE.test(name) && !name.split(".").some((part) => RESERVED.has(part));

/** `text` within `max` UTF-8 bytes, never through the middle of a character. */
export function cutBytes(text, max) {
	if (Buffer.byteLength(text, "utf8") <= max) return text;
	const bytes = Buffer.from(text, "utf8");
	let end = max;
	while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
	return bytes.subarray(0, end).toString("utf8");
}
/** `text` without its secrets, then cut: the other way round a token that stands across the end keeps a part no shape knows. */
const shortened = (text, max, redact) => cutBytes(redact(cutBytes(text, max * 4)), max);
/** A label's value as a field takes it, or null for one with nothing to say. */
function fieldValue(value, redact) {
	if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return null;
	const text = shortened(String(value).replace(/[\u0000-\u001f]+/g, " ").trim(), VALUE_BYTES, redact);
	return text === "" ? null : text;
}
/** The first `FIELDS_MAX` usable pairs, `first` before the rest in name order, so two deliveries of one alert read alike. */
function fieldsOf(pairs, first, redact) {
	const usable = new Map();
	for (const [name, value] of pairs) {
		if (typeof name !== "string" || !usableName(name)) continue;
		const text = fieldValue(value, redact);
		if (text !== null) usable.set(name, text);
	}
	const names = [...first.filter((name) => usable.has(name)), ...[...usable.keys()].filter((name) => !first.includes(name)).sort()];
	return Object.fromEntries(names.slice(0, FIELDS_MAX).map((name) => [name, usable.get(name)]));
}
const samplesOf = (lines, redact) => lines.filter((line) => typeof line === "string" && line.trim() !== "").slice(0, SAMPLES_MAX).map((line) => shortened(line, SAMPLE_BYTES, redact));

/** A finding's severity for a vendor's word: a word nobody here knows, and none at all, is a warning. */
export function severityOf(word) {
	const said = typeof word === "string" ? word.trim().toLowerCase() : "";
	if (WATCH_SEVERITIES.includes(said)) return said;
	return Object.hasOwn(SEVERITY_WORDS, said) ? SEVERITY_WORDS[said] : "warning";
}

/** When it was first seen, no later than `now`: a sender's clock ahead of this one must not refuse its alert. */
function seenAt(text, now) {
	const at = typeof text === "string" && text.length <= 64 ? Date.parse(text) : Number.NaN;
	return new Date(Number.isFinite(at) && at > 0 && at <= now ? at : now).toISOString();
}

function alertmanager(body, source, now, named, redact) {
	if (!Array.isArray(body.alerts)) return null;
	const said = { findings: [], resolved: 0, over: 0, invalid: 0 };
	const severityLabel = source.severityLabel ?? "severity";
	for (const alert of body.alerts) {
		if (plain(alert) && alert.status === "resolved") { said.resolved++; continue; }
		if (said.findings.length >= WATCH_ALERTS_MAX) { said.over++; continue; }
		if (!plain(alert) || !plain(alert.labels) || typeof alert.startsAt !== "string") { said.invalid++; continue; }
		const labels = Object.entries(alert.labels);
		// Grafana and Alertmanager both send one. An alert without it is known by its labels, which is what a fingerprint is of.
		const mark = typeof alert.fingerprint === "string" && alert.fingerprint !== "" ? alert.fingerprint : digest(labels.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
		const notes = plain(alert.annotations) ? Object.entries(alert.annotations) : [];
		said.findings.push({
			delivery: digest("alertmanager", mark, alert.startsAt),
			finding: {
				fields: fieldsOf(labels.filter(([name]) => named.includes(name) || !SECRET_NAME_RE.test(name)), ["alertname"], redact),
				severity: severityOf(alert.labels[severityLabel]),
				count: 1,
				firstSeen: seenAt(alert.startsAt, now),
				lastSeen: new Date(now).toISOString(),
				samples: samplesOf(notes.filter(([, value]) => typeof value === "string" && value.trim() !== "").map(([name, value]) => `${name}: ${value}`), redact),
			},
		});
	}
	// `max_alerts` cut some off before they were sent: they never reach a rule, which the answer and the log say.
	if (Number.isSafeInteger(body.truncatedAlerts) && body.truncatedAlerts > 0) said.over += body.truncatedAlerts;
	return said;
}

/** A Sentry event's project by its name where its address holds one, else its number. */
function sentryProject(event) {
	const named = typeof event.url === "string" ? /\/api\/0\/projects\/[^/]+\/([a-z0-9_-]+)\//.exec(event.url)?.[1] : null;
	return named ?? event.project;
}

function sentry(body, source, now, named, redact) {
	const event = plain(body.data) ? body.data.event : undefined;
	// Sentry signs and sends more than alerts (an installation, a comment, an issue's change). None of them is a finding, and an
	// error would make Sentry switch the webhook off, so each is taken and does nothing.
	if (body.action !== "triggered" || !plain(event)) return { findings: [], resolved: 0, over: 0, invalid: 0, ignored: true };
	if (typeof event.event_id !== "string" || event.event_id === "" || event.event_id.length > 128) return null;
	const meta = plain(event.metadata) ? event.metadata : {};
	const rule = typeof body.data.triggered_rule === "string" ? body.data.triggered_rule : "";
	const tags = Array.isArray(event.tags) ? event.tags.filter((tag) => Array.isArray(tag) && tag.length === 2) : [];
	// Issue #1323 names what a finding holds. A tag beside that can be a person or an address with a key in it, so it is taken where a rule names it.
	const own = [["project", sentryProject(event)], ["environment", event.environment ?? tags.find(([name]) => name === "environment")?.[1]], ["error.type", meta.type], ["issue", event.issue_id], ["rule", rule]];
	return {
		resolved: 0, over: 0, invalid: 0,
		findings: [{
			delivery: digest("sentry", event.event_id, rule),
			finding: {
				fields: fieldsOf([...tags.filter(([name]) => named.includes(name)), ...own.filter(([, value]) => value !== undefined && value !== null)], own.map(([name]) => name), redact),
				severity: severityOf(event.level),
				count: 1,
				firstSeen: seenAt(event.datetime, now),
				lastSeen: new Date(now).toISOString(),
				samples: samplesOf([event.title, event.culprit, event.message, typeof event.web_url === "string" ? event.web_url : null], redact),
			},
		}],
	};
}

const READERS = Object.freeze({ alertmanager, sentry });

/**
 * A vendor's delivery as findings: `{ findings: [{ delivery, finding }], resolved, over, invalid, ignored? }`, or null for a body
 * that is not that vendor's. `delivery` is what the store knows each alert by, `named` the fields the source's rules match or tell apart by.
 * `redact` takes a secret out of a text before it is cut.
 */
export function readVendorAlerts(source, body, now = Date.now(), named = [], redact = (text) => text) {
	if (!plain(body) || !Object.hasOwn(READERS, source.format ?? "")) return null;
	return READERS[source.format](body, source, now, named, redact);
}
