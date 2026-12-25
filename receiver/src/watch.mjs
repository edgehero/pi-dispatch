import { makeWatchVerifiedHandler } from "./verify-watch.mjs";
import { isHealthSource, parseWatchFinding, watchSecretsMissing } from "@edgehero/pi-dispatch/watch-contract";
import { ingestWatchFinding } from "@edgehero/pi-dispatch/watch-ingest";
import { respond } from "@edgehero/pi-dispatch/http-body";

export { ingestWatchFinding };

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
		const verified = makeWatchVerifiedHandler({ secret, bodyLimit: declared.maxBodyBytes, now, log: (_event, fields) => log("watch_signature", { source, ...fields }) }, async ({ rawBody, delivery }, reply) => {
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
