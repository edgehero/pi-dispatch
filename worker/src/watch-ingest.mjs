import { createHash } from "node:crypto";
import { makeRedactor } from "./redact-secrets.mjs";
import { cutBytes, SAMPLE_BYTES, VALUE_BYTES } from "./watch-formats.mjs";
import { matchesWatchFinding, parseWatchFinding, watchFingerprint, watchRuleDigest } from "./watch-contract.mjs";

const withoutTokens = makeRedactor({ values: [] });
/** What a redaction made longer is cut again, so taking a secret out never costs the alert it stood in. A text that was too long before stays so, and is refused. */
const within = (before, after, max) => (typeof before === "string" && Buffer.byteLength(before) <= max ? cutBytes(after, max) : after);

/**
 * The one admission of a watch finding, whoever made it: a signed push and a host pull (the receiver) and a health target's
 * measurement (the worker, issue #1316), so a rule's window, cooldown and caps hold for all three. Deterministic, no model.
 * A finding already answered is known by its `delivery` and changes nothing; `repeats` is a sender that says again and again what goes
 * on, whose suppressed or capped finding is judged anew
 * and counted once: against the source's day, and in the rule's verdicts. Collector text is discarded by default. `signature` says how the finding came: `verified`, `host-pull` or `measured`.
 */
export async function ingestWatchFinding({ cfg, store, enqueue, source, finding, delivery, log = () => {}, redact = () => "[redacted]", signature = "verified", repeats = false }) {
	const sources = cfg.watchSources ?? cfg.triggers?.watchSources ?? {};
	if (!Object.hasOwn(sources, source)) throw new Error("watch source not configured");
	const declared = sources[source];
	// Issue #1323: a label is chosen by whoever set the alert up, so a token in one is taken out by its shape, as anywhere it is kept.
	const fields = finding.fields && typeof finding.fields === "object" ? Object.fromEntries(Object.entries(finding.fields).map(([key, value]) => [key, typeof value === "string" ? within(value, withoutTokens(value), VALUE_BYTES) : value])) : finding.fields;
	const safeFinding = parseWatchFinding({ ...finding, fields, samples: finding.samples.map(sample => within(sample, redact(sample), SAMPLE_BYTES)) });
	const rules = cfg.watchTriggers ?? cfg.triggers?.watch ?? [];
	const results = [];
	// Validate every matching identity before any rule can enqueue, so one malformed finding
	// cannot partially start work and then receive a determinate bad-input response.
	for (const entry of rules) { const rule = entry.on ?? entry; if (rule.source === source && matchesWatchFinding(rule, safeFinding)) watchFingerprint(source, rule, safeFinding); }
	for (const entry of rules) {
		const rule = entry.on ?? entry;
		if (rule.source !== source) continue;
		if (!matchesWatchFinding(rule, safeFinding)) {
			await store.recordVerdict?.(rule.id, source, "unmatched");
			continue;
		}
		const policyDigest = watchRuleDigest(entry);
		const result = await store.ingest({ source, rule, finding: { ...safeFinding, policyDigest }, delivery, sourceMaxPerDay: declared.maxPerDay, repeats });
		if (entry.run?.issue && store.noteIssueActivity) await store.noteIssueActivity({ target: entry.run.issue, source, ruleId: rule.id, fingerprint: result.fingerprint ?? watchFingerprint(source, rule, safeFinding) });
		// Said again, it counts nowhere twice, but it did arrive: the Watch page's last delivery follows it.
		await store.recordVerdict?.(rule.id, source, result.replayed || result.repeated ? "again" : result.status);
		if (result.id && !result.repeated && store.appendTrace) {
			const traceId = createHash("sha256").update(JSON.stringify([source, rule.id, delivery])).digest("hex");
			await store.appendTrace(result.id, { id: `${traceId}-stream`, kind: "stream", source, signature, count: safeFinding.count, fingerprint: result.fingerprint });
			await store.appendTrace(result.id, { id: `${traceId}-rule`, kind: "rule", ruleId: rule.id, status: result.status, checks: { match: "passed", threshold: "at-window-end", cooldown: result.status === "suppressed" ? "active" : "passed", cap: result.status === "capped" ? "refused" : "passed" } });
		}
		if (result.status === "held") await enqueue({ id: result.id, ruleId: rule.id, dueAt: result.dueAt });
		log("watch_delivery", { source, trigger: rule.id, fingerprint: result.fingerprint?.slice(0, 12), verdict: result.status });
		results.push({ trigger: rule.id, ...result });
	}
	const status = results.some(x => x.status === "held") ? "held" : results.some(x => x.status === "capped") ? "capped" : results.some(x => x.status === "suppressed") ? "suppressed" : "unmatched";
	return { status, results };
}
