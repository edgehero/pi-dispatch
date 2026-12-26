import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isJsonContentType, readRawBody, respond } from "@edgehero/pi-dispatch/http-body";
import { WATCH_BODY_MAX, WATCH_FORMATS } from "@edgehero/pi-dispatch/watch-contract";

export const WATCH_TIMESTAMP_TOLERANCE_MS = 300000;
const DELIVERY_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
export function watchSigningMessage(timestamp, delivery, rawBody) {
	return Buffer.concat([Buffer.from(`v1.${timestamp}.${delivery}.`), Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody)]);
}
export function verifyWatchSignature({ secret, timestamp, delivery, signature, rawBody, now = () => Date.now() }) {
	if (typeof timestamp !== "string" || !/^[1-9][0-9]{0,11}$/.test(timestamp) || typeof delivery !== "string" || !DELIVERY_RE.test(delivery) || typeof signature !== "string" || !/^v1=[a-f0-9]{64}$/.test(signature)) return false;
	if (Math.abs(now() - Number(timestamp) * 1000) > WATCH_TIMESTAMP_TOLERANCE_MS) return false;
	const expected = createHmac("sha256", secret).update(watchSigningMessage(timestamp, delivery, rawBody)).digest();
	return timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex"));
}
/** Whether `header` is exactly `Bearer <secret>` (issue #1323), compared by digest, so neither its length nor its bytes show in the time. */
export function verifyWatchBearer({ secret, header }) {
	if (typeof header !== "string" || !/^bearer /i.test(header)) return false;
	const sum = (text) => createHash("sha256").update(text).digest();
	return timingSafeEqual(sum(header.slice(7)), sum(secret));
}
/** Whether `signature` is Sentry's over exactly these bytes: the hex HMAC-SHA256 with the integration's client secret. */
export function verifySentrySignature({ secret, signature, rawBody }) {
	if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return false;
	return timingSafeEqual(createHmac("sha256", secret).update(rawBody).digest(), Buffer.from(signature, "hex"));
}
/**
 * The checks a source may declare (`verify`), each `{ present(headers), ok({ secret, headers, rawBody, now }) }`. One is applied,
 * the source's own, whatever headers a request brings: a delivery with another check's valid headers is refused like any other.
 */
const CHECKS = Object.freeze({
	"hmac-sha256": {
		present: (h) => ["x-watch-timestamp", "x-watch-id", "x-watch-signature"].every((name) => typeof h[name] === "string"),
		ok: ({ secret, headers, rawBody, now }) => verifyWatchSignature({ secret, timestamp: headers["x-watch-timestamp"], delivery: headers["x-watch-id"], signature: headers["x-watch-signature"], rawBody, now }),
	},
	bearer: { present: (h) => typeof h.authorization === "string", ok: ({ secret, headers }) => verifyWatchBearer({ secret, header: headers.authorization }) },
	sentry: { present: (h) => typeof h["sentry-hook-signature"] === "string", ok: ({ secret, headers, rawBody }) => verifySentrySignature({ secret, signature: headers["sentry-hook-signature"], rawBody }) },
});
/** The largest body each check is asked for: its format's. */
const BODY_LIMITS = Object.freeze(Object.fromEntries(Object.entries(WATCH_FORMATS).map(([format, verify]) => [verify, WATCH_BODY_MAX[format]])));
/** `verify` is the source's own check (`watch-contract.mjs`, `WATCH_FORMATS`), never read from the request. */
export function makeWatchVerifiedHandler({ secret, verify = "hmac-sha256", bodyLimit = 65536, now = () => Date.now(), log = () => {} }, onVerified) {
	const check = Object.hasOwn(CHECKS, verify) ? CHECKS[verify] : null;
	if (check === null) throw new Error("watch verification is unknown");
	if (typeof secret !== "string" || !secret) throw new Error("watch verification requires a non-empty secret");
	if (!Number.isSafeInteger(bodyLimit) || bodyLimit < 1 || bodyLimit > BODY_LIMITS[verify]) throw new Error("watch body limit is invalid");
	return async function watchVerifiedHandler(req, res) {
		try {
			if (req.method !== "POST") return respond(res, 405, { error: "method not allowed" });
			if (!isJsonContentType(req.headers["content-type"])) return respond(res, 415, { error: "unsupported media type" });
			if (!check.present(req.headers)) { log("watch_signature", { verdict: "missing" }); return respond(res, 401, { error: "invalid watch signature" }); }
			const length = Number(req.headers["content-length"]);
			if (Number.isFinite(length) && length > bodyLimit) return respond(res, 413, { error: "payload too large" });
			let raw;
			try { raw = await readRawBody(req, bodyLimit); } catch (error) {
				if (error?.code === "E_PAYLOAD_TOO_LARGE") return respond(res, 413, { error: "payload too large" });
				throw error;
			}
			if (!check.ok({ secret, headers: req.headers, rawBody: raw, now })) { log("watch_signature", { verdict: "invalid" }); return respond(res, 401, { error: "invalid watch signature" }); }
			await onVerified({ rawBody: raw.toString("utf8"), delivery: req.headers["x-watch-id"], timestamp: req.headers["x-watch-timestamp"], headers: req.headers }, res);
		} catch {
			// Neither body, header values nor exception messages belong in receiver logs.
			if (!res.headersSent) respond(res, 503, { error: "watch delivery unavailable" });
		}
	};
}
