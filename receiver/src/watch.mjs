import { makeWatchVerifiedHandler } from "./verify-watch.mjs";
import { isHealthSource, parseWatchFinding, watchFormatOf, watchSecretsMissing } from "@edgehero/pi-dispatch/watch-contract";
import { readVendorAlerts } from "@edgehero/pi-dispatch/watch-formats";
import { makeRedactor } from "@edgehero/pi-dispatch/redact-secrets";
import { ingestWatchFinding } from "@edgehero/pi-dispatch/watch-ingest";
import { respond } from "@edgehero/pi-dispatch/http-body";

export { ingestWatchFinding };

/** A word that names a secret, and what is written after it. Every run is bounded: what an alert says can be anybody's text, read on the one thread that answers every forge. */
const NAMED_SECRET = /((?:password|passwd|token|secret|api[-_]?key|credential)[\w.-]{0,40}\\?["']?\s{0,4}[:=]\s{0,4})(?:"[^"\r\n]{0,1024}"|'[^'\r\n]{0,1024}'|\S{1,2048})/gi;
/** A cookie or an authorization, whose whole line is the value. */
const COOKIE = /(\b(?:cookie|authorization)["']?\s{0,4}[:=]\s{0,4})[^\r\n]{1,4096}/gi;

/**
 * A vendor's delivery (issue #1323): each alert as a finding of its own, through the one admission above. An alert that cannot be
 * one is counted `invalid` and never sinks the others, since the sender would send the whole group again and lose it the same way.
 * A store that fails does refuse the delivery: its sender retries, and an alert already taken is known by its own id.
 */
async function ingestVendorDelivery({ source, declared, body, now, log, secret, ...rest }) {
	// What the alert says is what a job needs to look into it, so it is kept without what looks like a secret. A collector's own sample is not.
	const known = makeRedactor({ values: [secret].filter(Boolean) });
	const redact = (text) => known(text).replace(NAMED_SECRET, "$1[redacted]").replace(COOKIE, "$1[redacted]");
	const rules = (rest.cfg.watchTriggers ?? rest.cfg.triggers?.watch ?? []).map((entry) => entry.on ?? entry).filter((on) => on.source === source);
	const read = readVendorAlerts(declared, body, now(), rules.flatMap((on) => [...Object.keys(on.match?.labels ?? {}), ...(on.fingerprint ?? [])]), redact);
	if (read === null) return null;
	if (read.ignored) return { status: "ignored", alerts: { taken: 0 } };
	// Alertmanager says every few minutes what still goes on, under one id. Sentry sends an alert once, so the same one again is a retry or a replay.
	const repeats = watchFormatOf(declared) === "alertmanager";
	const counts = { taken: 0, held: 0, suppressed: 0, capped: read.over, unmatched: 0, invalid: read.invalid, resolved: read.resolved };
	for (const { delivery, finding } of read.findings) {
		try {
			const { status } = await ingestWatchFinding({ ...rest, source, finding, delivery, log, redact, repeats });
			counts.taken++;
			counts[status]++;
		} catch (error) {
			if (!error?.piDispatchConfig) throw error;
			counts.invalid++;
		}
	}
	// For the Watch page alone: a count that could not be kept never refuses a delivery whose alerts were taken.
	if (read.over > 0) try { await rest.store?.recordLeftOut?.(source, read.over); } catch { log("watch_left_out_uncounted", { source, over: read.over }); }
	if (read.over > 0 || counts.invalid > 0) log("watch_alerts_left_out", { source, over: read.over, invalid: counts.invalid });
	return { status: ["held", "capped", "suppressed", "unmatched"].find((status) => counts[status] > 0) ?? (counts.invalid > 0 ? "invalid" : "resolved"), alerts: counts };
}

/** Config is read per request so a reviewed source removal takes effect without restarting. */
export function makeWatchHandler({ cfg, store, enqueue, env = process.env, now = () => Date.now(), log = () => {}, redact = () => "[redacted]" }) {
	return async function watchHandler(req, res, namedSource) {
		const source = namedSource ?? String(req.url ?? "").split("?")[0].match(/^\/watch\/([a-zA-Z0-9_-]+)\/?$/)?.[1];
		const sources = cfg.watchSources ?? cfg.triggers?.watchSources ?? {};
		if (!source || !Object.hasOwn(sources, source)) return respond(res, 404, { error: "watch source not configured" });
		// Issue #1316: a health source is measured by the worker and has no secret, so there is no push to it: refused as a name
		// nobody configured, which tells an unsigned caller nothing.
		if (isHealthSource(sources[source])) return respond(res, 404, { error: "watch source not configured" });
		const declared = sources[source]; const secret = env[declared.secretEnv];
		// The loader's own predicate (issue #994), so a blank secret is missing here as it is to `serve`'s start: a secret of
		// spaces is a key anyone can sign with, and only a caller that loads as a command other than `serve` reaches this.
		if (watchSecretsMissing({ [source]: declared }, env).length > 0) return respond(res, 503, { error: "watch source secret unavailable" });
		const verified = makeWatchVerifiedHandler({ secret, verify: declared.verify, bodyLimit: declared.maxBodyBytes, now, log: (_event, fields) => log("watch_signature", { source, ...fields }) }, async ({ rawBody, delivery }, reply) => {
			if (watchFormatOf(declared) !== "finding") {
				let body;
				try { body = JSON.parse(rawBody); } catch { return respond(reply, 400, { error: "invalid watch alerts" }); }
				const result = await ingestVendorDelivery({ cfg, store, enqueue, source, declared, body, now, log, secret: env[declared.secretEnv] });
				return result === null ? respond(reply, 400, { error: "invalid watch alerts" }) : respond(reply, 202, result);
			}
			let finding;
			try { finding = parseWatchFinding(JSON.parse(rawBody)); } catch { return respond(reply, 400, { error: "invalid watch finding" }); }
			if (finding.source !== undefined && finding.source !== source) return respond(reply, 400, { error: "finding source mismatch" });
			try {
				const result = await ingestWatchFinding({ cfg, store, enqueue, source, finding, delivery, log, redact });
				return respond(reply, 202, result);
			} catch (error) { if (error?.piDispatchConfig) return respond(reply, 400, { error: "invalid watch finding" }); throw error; }
		});
		return verified(req, res);
	};
}
