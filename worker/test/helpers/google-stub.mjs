/**
 * A stub of Google's token endpoint for the Google AI Ultra plan's sign-in and renewal (issue #1397). No live account
 * exists for this project (`specs/open-questions.md`), so every test of the sign-in runs against this: a `fetch` that
 * answers `https://oauth2.googleapis.com/token` alone, checks each DPoP proof the way Google's docs say a token endpoint
 * does (a `dpop+jwt` ES256 header carrying the public key and never `d`, `htm` POST, `htu` the endpoint, a `jti`, an
 * `iat`, the code's hash as `jti` on the code exchange, and a signature that verifies under the key), and records every
 * call. What a real Google answers beyond this is the open question's, not this stub's.
 */
import { createHash } from "node:crypto";

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const QUOTA_SCOPE = "https://www.googleapis.com/auth/generative-language.peruserquota";
export const OWN_CLIENT = Object.freeze({ id: "424242424242-ownfixture01.apps.googleusercontent.com", secret: "own-client-secret-fixture-0001" });

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const unb64 = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));

/** An ID token as Google's token endpoint returns it: claims only, since pi reads them without the signature. */
export const idToken = (claims) => `${b64({ alg: "RS256", kid: "fixture" })}.${b64(claims)}.c2lnbmF0dXJl`;

/** A P-256 key as pi makes it at sign-in, as a JWK with `d`. */
export async function dpopKey() {
	const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
	const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", privateKey);
	return { kty, crv, x, y, d };
}

/** A DPoP proof's parts, its signature checked under the key its header carries; throws on any rule broken. */
export async function readProof(proof) {
	const [header64, payload64, signature64] = String(proof).split(".");
	const header = unb64(header64);
	const payload = unb64(payload64);
	if (header.typ !== "dpop+jwt" || header.alg !== "ES256" || header.jwk?.kty !== "EC" || header.jwk?.crv !== "P-256" || "d" in header.jwk) throw new Error("proof header");
	if (payload.htm !== "POST" || payload.htu !== TOKEN_URL || typeof payload.jti !== "string" || !Number.isSafeInteger(payload.iat)) throw new Error("proof claims");
	const key = await crypto.subtle.importKey("jwk", header.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
	const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature64, "base64url"), new TextEncoder().encode(`${header64}.${payload64}`));
	if (!ok) throw new Error("proof signature");
	return { header, payload };
}

/**
 * The stub: `{ fetch, calls, authorize }`. `authorize(url)` records the sign-in link's parameters (the client, the
 * redirect, the state and nonce) so the code exchange can answer with an ID token for them. `answers` is a list of
 * functions, one per call to the endpoint in order, each `({ body, proof, call }) => Response`; past its end every call
 * gets the default answer: a code exchange with the quota scope, or a refresh with a new access token and a nonce.
 */
export function googleStub({ now, answers = [], scope = `openid email profile ${QUOTA_SCOPE}`, nonceHeader = "nonce-from-google-1" } = {}) {
	const calls = [];
	let link = null;
	const defaultAnswer = ({ body, call }) => {
		if (body.grant_type === "authorization_code") {
			return Response.json({ access_token: `ya29.access-from-code-${call}-0123456789`, refresh_token: "1//refresh-secret-fixture-0123", expires_in: 3599, scope, token_type: "DPoP", id_token: idToken({ iss: "https://accounts.google.com", aud: link?.clientId, nonce: link?.nonce, exp: Math.floor(now() / 1000) + 3600, sub: "private-google-subject" }) });
		}
		return Response.json({ access_token: `ya29.access-from-refresh-${call}-0123456789`, expires_in: 3599, token_type: "Bearer" }, { headers: { "DPoP-Nonce": nonceHeader } });
	};
	async function fetch(url, options = {}) {
		if (String(url) !== TOKEN_URL) throw new Error(`the stub answers only the token endpoint, not ${url}`);
		const body = Object.fromEntries(new URLSearchParams(options.body));
		const proof = await readProof(options.headers?.DPoP);
		const call = calls.length + 1;
		calls.push({ body, proof, headers: options.headers });
		if (body.grant_type === "authorization_code" && proof.payload.jti !== createHash("sha256").update(body.code).digest("base64url")) throw new Error("the code exchange's jti is the code's hash");
		const answer = answers[call - 1] ?? defaultAnswer;
		return answer({ body, proof, call });
	}
	return {
		fetch,
		calls,
		get link() { return link; },
		authorize(url) {
			const params = new URL(url).searchParams;
			link = { url, clientId: params.get("client_id"), redirectUri: params.get("redirect_uri"), state: params.get("state"), nonce: params.get("nonce"), scope: params.get("scope"), challenge: params.get("code_challenge"), method: params.get("code_challenge_method") };
			return link;
		},
	};
}
