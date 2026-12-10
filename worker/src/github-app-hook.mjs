/**
 * A host's GitHub App webhook secret (issue #1293 PR 5, `INT-HOST-SEAL-KEY`): where a host's GitHub source is its App
 * (`GITHUB_AUTH_SOURCE=app` with the App's id and key), the console's Generate secret for `WEBHOOK_SECRET` sets the App's
 * webhook secret to the same value, so GitHub signs with the secret the receiver verifies with. One call:
 * `PATCH https://api.github.com/app/hook/config` `{ secret }`, signed with the App's JWT (`mintAppJwt`, the setup's own
 * RS256 signer). Bounded at 10 seconds; the answer is true only for GitHub's 200. Never the value, the key, the JWT or
 * GitHub's body in a log or an error: the caller gets a boolean.
 */
import * as nodeFs from "node:fs";

export const APP_HOOK_CONFIG_URL = "https://api.github.com/app/hook/config";
const USER_AGENT = "pi-dispatch-worker";
const HOOK_TIMEOUT_MS = 10_000;

export function makeGithubAppHook({ appId, privateKey = null, privateKeyPath = null, fs = nodeFs, fetch = globalThis.fetch, now = Date.now, timeoutMs = HOOK_TIMEOUT_MS, mint = null } = {}) {
	const id = typeof appId === "string" ? appId.trim() : "";
	const inline = typeof privateKey === "string" && privateKey.trim() !== "" ? privateKey : null;
	const path = typeof privateKeyPath === "string" && privateKeyPath.trim() !== "" ? privateKeyPath : null;
	return {
		/** Whether this host holds the App's id and a key to sign with (read at its start, as the worker reads them). */
		held: () => /^\d{1,12}$/.test(id) && (inline !== null || path !== null),
		/** Set the App's webhook secret: true where GitHub answered 200, false for anything else. */
		async setHookSecret(value) {
			if (!/^\d{1,12}$/.test(id) || typeof value !== "string" || value === "" || typeof fetch !== "function") return false;
			let pem;
			try {
				pem = inline ?? fs.readFileSync(path, "utf8");
			} catch {
				return false;
			}
			let jwt;
			try {
				const sign = mint ?? (await import("./github-app-setup.mjs")).mintAppJwt;
				jwt = sign(id, pem, Math.floor(Number(now()) / 1000));
			} catch {
				return false;
			}
			try {
				const res = await fetch(APP_HOOK_CONFIG_URL, {
					method: "PATCH",
					headers: { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": USER_AGENT, "x-github-api-version": "2022-11-28" },
					body: JSON.stringify({ secret: value }),
					signal: AbortSignal.timeout(timeoutMs),
				});
				// The body is read and dropped: it echoes the config, never a thing to keep.
				await res.text().catch(() => "");
				return res.status === 200;
			} catch {
				return false;
			}
		},
	};
}
